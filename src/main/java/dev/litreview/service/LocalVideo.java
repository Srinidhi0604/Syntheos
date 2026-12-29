package dev.litreview.service;

import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.*;
import java.util.List;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;

/** Single GPU worker. No network or credentials are required for local rendering. */
public final class LocalVideo {
    private LocalVideo(){}
    private static final Path WAN=Path.of("data","wan");
    /** Every report video is this long, whichever renderer made it. */
    public static final int SECONDS=10;
    private static final int FRAMES=SECONDS*24;

    public static String encoder() throws IOException {
        String configured=System.getenv("SYNTHEOS_FFMPEG");
        if(configured!=null&&!configured.isBlank())return configured;
        Path bundled=WAN.resolve("ffmpeg.exe");
        if(Files.isRegularFile(bundled))return bundled.toAbsolutePath().toString();
        Path binaries=Path.of("target","visual-runtime","imageio_ffmpeg","binaries");
        if(Files.isDirectory(binaries)){
            try(var files=Files.list(binaries)){
                return files.filter(f->f.getFileName().toString().matches("ffmpeg-[A-Za-z0-9_.-]+\\.exe"))
                    .findFirst().map(f->f.toAbsolutePath().toString()).orElse("ffmpeg");
            }
        }
        return "ffmpeg";
    }

    private static void run(int timeout,String... args)throws IOException,InterruptedException{
        ProcessBuilder builder=new ProcessBuilder(args).redirectOutput(ProcessBuilder.Redirect.DISCARD)
            .redirectError(ProcessBuilder.Redirect.DISCARD);
        builder.environment().keySet().removeIf(k->k.toUpperCase().contains("KEY")||k.toUpperCase().contains("TOKEN"));
        Process process=builder.start();
        try{
            if(!process.waitFor(timeout,TimeUnit.SECONDS)||process.exitValue()!=0)
                throw new IOException("Renderer did not complete");
        }finally{if(process.isAlive())process.destroyForcibly();}
    }
    private static String component(String name){return WAN.resolve(name).toAbsolutePath().toString();}

    /** Joins two clips into one captioned film of exactly SECONDS. A clip that runs short holds its last frame. */
    public static void join(Path first,Path second,String finding,String cites,boolean hd,Path output)throws IOException,InterruptedException{
        int w=hd?1920:1280,h=hd?1080:720;
        Path caption=beside(output,".caption.png"),done=beside(output,".part.mp4");
        try{
            drawCaption(caption,w,h,finding,cites);
            // Two scenes of 5.2 s that overlap for 0.4 s make 10 s.
            String scene="scale="+w+":"+h+":force_original_aspect_ratio=increase,crop="+w+":"+h+",setsar=1,fps=24,"
                +"tpad=stop_mode=clone:stop_duration=6,trim=duration=5.2,setpts=PTS-STARTPTS,format=yuv420p";
            String picture="[0:v]"+scene+"[a];[1:v]"+scene+"[b];[a][b]xfade=transition=fade:duration=0.4:offset=4.8[f];"
                +"[f][2:v]overlay=0:0,format=yuv420p[v]";
            String sound=";[0:a]apad,atrim=0:5.2[c];[1:a]apad,atrim=0:5.2[d];[c][d]acrossfade=d=0.4[s]";
            List<String> start=List.of(encoder(),"-y","-nostdin","-loglevel","error","-i",first.toString(),"-i",second.toString(),"-i",caption.toString(),"-filter_complex");
            List<String> end=List.of("-frames:v",String.valueOf(FRAMES),"-c:v","libx264","-crf","19","-threads","2","-metadata","comment=Syntheos report video","-movflags","+faststart",done.toString());
            try{run(180,command(start,List.of(picture+sound,"-map","[v]","-map","[s]","-c:a","aac"),end));}
            catch(IOException silentClip){run(180,command(start,List.of(picture,"-map","[v]"),end));}// the free clips carry no audio track
            publish(done,output);
        }finally{Files.deleteIfExists(caption);Files.deleteIfExists(done);}
    }
    private static String[] command(List<String> start,List<String> middle,List<String> end){
        return java.util.stream.Stream.of(start,middle,end).flatMap(List::stream).toArray(String[]::new);
    }
    private static Path beside(Path output,String suffix){return output.resolveSibling(output.getFileName()+suffix);}

    /** Shows a film only once its last expected frame decodes, so a cut-off file never counts as finished. */
    static void publish(Path done,Path output)throws IOException,InterruptedException{
        Path probe=beside(output,".last.png");
        try{
            run(60,encoder(),"-y","-nostdin","-loglevel","error","-i",done.toString(),"-vf","select=eq(n\\,"+(FRAMES-1)+")","-frames:v","1",probe.toString());
            if(!Files.isRegularFile(probe)||Files.size(probe)==0)throw new IOException("Film is shorter than "+SECONDS+" seconds");
            Files.move(done,output,StandardCopyOption.REPLACE_EXISTING);
        }finally{Files.deleteIfExists(probe);}
    }

    /** Three timed cuts between the panels of a storyboard. */
    public static void storyboard(Path image,Path output)throws IOException,InterruptedException{
        Path done=beside(output,".part.mp4");
        try{
            run(90,encoder(),"-y","-nostdin","-loglevel","error","-loop","1","-framerate","24","-i",image.toString(),
                "-vf","crop=w=trunc(iw/6)*2:h=ih:x=min(2\\,floor(n/"+FRAMES/3+"))*out_w:y=0,"
                    +"scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:white,"
                    +"setsar=1,fade=in:0:8:color=white,fade=out:"+(FRAMES-8)+":8:color=white,format=yuv420p",
                "-frames:v",String.valueOf(FRAMES),"-c:v","libx264","-threads","2","-movflags","+faststart",done.toString());
            publish(done,output);
        }finally{Files.deleteIfExists(done);}
    }

    public static boolean wanReady(){
        return List.of("sd-cli.exe","wan.gguf","vae.safetensors","t5.gguf").stream().allMatch(name->Files.isRegularFile(WAN.resolve(name)));
    }
    /** One clip of about 5 seconds from the local Wan model. */
    public static void wan(String prompt,Path out)throws IOException,InterruptedException{
        run(900,component("sd-cli.exe"),"-M","vid_gen","--diffusion-model",component("wan.gguf"),
            "--t5xxl",component("t5.gguf"),"--vae",component("vae.safetensors"),
            "--mmap","--max-vram","4.5","--temporal-tiling",
            "-W","384","-H","224","--video-frames","41","--fps","8","--steps","16",
            "--cfg-scale","5","--sampling-method","euler","--flow-shift","3",
            "--disable-image-metadata","-p",prompt,"-n","text, watermark, chart, labels, blurry, static",
            "-o",out.toString());
    }

    /** The last resort: the finding and its sources, drawn here with no network and no model. */
    public static void card(String finding,String cites,Path output)throws IOException,InterruptedException{
        Path card=beside(output,".card.png"),done=beside(output,".part.mp4");
        try{
            drawCard(card,finding,cites);
            run(90,encoder(),"-y","-nostdin","-loglevel","error","-loop","1","-framerate","24","-i",card.toString(),
                "-vf","drawbox=x=0:y=704:w=iw:h=16:color=0x35726a:t=fill,drawbox=x=0:y=704:w=iw:h=16:color=0xeef4a6:t=fill:enable='gte(t,"+(SECONDS-0.5)+")',fade=in:0:10,fade=out:"+(FRAMES-8)+":8,format=yuv420p",
                "-frames:v",String.valueOf(FRAMES),"-c:v","libx264","-threads","2","-metadata","comment=Syntheos citation card",
                "-movflags","+faststart",done.toString());
            publish(done,output);
        }finally{Files.deleteIfExists(card);Files.deleteIfExists(done);}
    }

    /** A see-through layer for the lower part of a film: the finding, its sources and what the footage is. */
    private static void drawCaption(Path path,int w,int h,String text,String refs)throws IOException{
        BufferedImage image=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);
        Graphics2D g=image.createGraphics();
        try{
            g.scale(w/1280.0,h/720.0);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setPaint(new GradientPaint(0,430,new Color(5,20,18,0),0,600,new Color(5,20,18,225)));
            g.fillRect(0,430,1280,290);
            g.setColor(Color.WHITE);
            wrap(g,new Font("SansSerif",Font.PLAIN,30),text,64,572,1150,38,610);
            g.setFont(new Font("SansSerif",Font.BOLD,20));g.setColor(new Color(0xeef4a6));
            g.drawString("Sources  "+refs.substring(0,Math.min(refs.length(),60)),64,668);
            String label="AI-generated illustration";
            g.setColor(new Color(255,255,255,215));
            g.drawString(label,1216-g.getFontMetrics().stringWidth(label),668);
        }finally{g.dispose();}
        ImageIO.write(image,"png",path.toFile());
    }

    /** Draws wrapped lines until the last baseline; text that does not fit ends in an ellipsis. */
    private static void wrap(Graphics2D g,Font font,String text,int x,int y,int width,int step,int last){
        g.setFont(font);
        var layout=new java.awt.font.LineBreakMeasurer(new java.text.AttributedString(
            text,java.util.Map.of(java.awt.font.TextAttribute.FONT,font)).getIterator(),g.getFontRenderContext());
        for(;layout.getPosition()<text.length()&&y<=last;y+=step){
            var line=layout.nextLayout(width);
            line.draw(g,x,y);
            if(y+step>last&&layout.getPosition()<text.length())g.drawString("…",x+line.getVisibleAdvance(),y);
        }
    }

    private static void drawCard(Path path,String text,String refs)throws IOException{
        BufferedImage image=new BufferedImage(1280,720,BufferedImage.TYPE_INT_RGB);
        Graphics2D g=image.createGraphics();
        try{
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setPaint(new GradientPaint(0,0,new Color(0x0e4c47),1280,720,new Color(0x0d1f1b)));
            g.fillRect(0,0,1280,720);
            g.setFont(new Font("SansSerif",Font.BOLD,23));g.setColor(new Color(0xeef4a6));
            g.drawString("SYNTHEOS     /     RESEARCH FINDING",80,90);
            g.drawString("Sources  "+refs.substring(0,Math.min(refs.length(),65)),80,635);
            g.setColor(Color.WHITE);
            wrap(g,new Font("Serif",Font.PLAIN,44),text,80,192,1080,55,535);
        }finally{g.dispose();}
        ImageIO.write(image,"png",path.toFile());
    }
}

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
    private static final Path DIR=Path.of("data","visuals");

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

    public static String render(String id,String finding,String style,String cites,boolean useWan)throws Exception{
        java.util.UUID.fromString(id);
        Files.createDirectories(DIR);
        Path output=DIR.resolve(id+".mp4"),raw=DIR.resolve(id+".avi"),card=DIR.resolve(id+".png");
        try{
            if(useWan&&List.of("sd-cli.exe","wan.gguf","vae.safetensors","t5.gguf").stream()
                    .allMatch(name->Files.isRegularFile(WAN.resolve(name)))){
                try{
                    String prompt=style+" science documentary, slow camera glide, cinematic light, conceptual illustration of "+
                        finding.substring(0,Math.min(480,finding.length()));
                    run(900,component("sd-cli.exe"),"-M","vid_gen","--diffusion-model",component("wan.gguf"),
                        "--t5xxl",component("t5.gguf"),"--vae",component("vae.safetensors"),
                        "--mmap","--max-vram","4.5","--temporal-tiling",
                        "-W","384","-H","224","--video-frames","41","--fps","8","--steps","16",
                        "--cfg-scale","5","--sampling-method","euler","--flow-shift","3",
                        "--disable-image-metadata","-p",prompt,"-n","text, watermark, chart, labels, blurry, static",
                        "-o",raw.toString());
                    run(90,encoder(),"-y","-nostdin","-loglevel","error","-i",raw.toString(),
                        "-vf","scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,fps=24,format=yuv420p",
                        "-t","5","-c:v","libx264","-threads","2","-metadata","comment=Wan 2.1 T2V 1.3B",
                        "-movflags","+faststart",output.toString());
                    if(Files.size(output)>1000)return "Wan 2.1 T2V 1.3B";
                }catch(IOException unavailable){
                    System.getLogger("LocalVideo").log(System.Logger.Level.WARNING,"Wan unavailable. Rendering citation card.");
                }
            }
            // Last resort when the GPU, weights or runtime are unavailable.
            drawCard(card,finding,cites);
            run(60,encoder(),"-y","-nostdin","-loglevel","error","-loop","1","-framerate","24","-i",card.toString(),
                "-vf","drawbox=x=0:y=704:w=iw:h=16:color=0x35726a:t=fill,drawbox=x=0:y=704:w=iw:h=16:color=0xeef4a6:t=fill:enable='gte(t,4.5)',fade=in:0:10,fade=out:112:8,format=yuv420p",
                "-frames:v","120","-c:v","libx264","-threads","2","-metadata","comment=Syntheos citation card",
                "-movflags","+faststart",output.toString());
            return "Syntheos citation card";
        }finally{
            Files.deleteIfExists(raw);Files.deleteIfExists(card);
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
            g.setColor(Color.WHITE);g.setFont(new Font("Serif",Font.PLAIN,44));
            var layout=new java.awt.font.LineBreakMeasurer(new java.text.AttributedString(
                text,java.util.Map.of(java.awt.font.TextAttribute.FONT,g.getFont())).getIterator(),g.getFontRenderContext());
            for(int y=192;layout.getPosition()<text.length()&&y<=535;y+=55){
                var line=layout.nextLayout(1080);
                line.draw(g,80,y);
                if(y+55>535&&layout.getPosition()<text.length())g.drawString("…",1170,y);
            }
        }finally{g.dispose();}
        ImageIO.write(image,"png",path.toFile());
    }
}

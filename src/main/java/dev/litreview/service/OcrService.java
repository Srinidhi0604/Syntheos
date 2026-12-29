package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.regex.Pattern;

/**
 * Reads workpad sketches with DeepSeek-OCR (deepseek-ai/DeepSeek-OCR) served behind an OpenAI-compatible
 * chat-completions API (vLLM or tools/ocr). Configured by SYNTHEOS_OCR_* env vars; never invents text when unset.
 */
@Service
public class OcrService {
    public static final String ENGINE="deepseek-ocr";
    /** Which DeepSeek-OCR task prompt to send. */
    public enum Mode{TEXT,FIGURE;
        public String wire(){return name().toLowerCase(java.util.Locale.ROOT);}
        /** "figure" for a drawn diagram, anything else (including null) for plain text. */
        public static Mode of(String raw){return raw!=null&&raw.strip().equalsIgnoreCase("figure")?FIGURE:TEXT;}
    }
    /** The model card's grounding prompt, which lays a figure out as markdown; the card lists no figure-specific prompt. */
    public static final String DEFAULT_FIGURE_PROMPT="<|grounding|>Convert the document to markdown.";
    /** Endpoint and model settings; {@code extraBody} is an optional JSON object merged into each request (vLLM extra_body). {@code url} is null when OCR is not configured. */
    public record Config(String url,String model,String key,String prompt,Duration timeout,String extraBody,String figurePrompt){}
    /** Recognized text plus the model that produced it. */
    public record Region(String label,int x1,int y1,int x2,int y2){}
    public record Result(String model,String text,Mode mode,java.util.List<Region> regions){}
    private static final Pattern BOX=Pattern.compile("\\[\\s*(\\d{1,4})\\s*,\\s*(\\d{1,4})\\s*,\\s*(\\d{1,4})\\s*,\\s*(\\d{1,4})\\s*\\]");
    static java.util.List<Region> regions(String raw){
        var out=new java.util.ArrayList<Region>();
        var ref=REF.matcher(raw);
        var det=DET.matcher(raw);
        while(ref.find()&&out.size()<128){
            int offset=ref.end();
            while(offset<raw.length()&&Character.isWhitespace(raw.charAt(offset)))offset++;
            if(!det.region(offset,raw.length()).lookingAt())continue;
            var box=BOX.matcher(det.group());
            while(box.find()&&out.size()<128){
                int x=Integer.parseInt(box.group(1)),y=Integer.parseInt(box.group(2));
                int right=Integer.parseInt(box.group(3)),bottom=Integer.parseInt(box.group(4));
                if(right>x&&bottom>y&&right<=1000&&bottom<=1000)
                    out.add(new Region(ref.group(1).strip(),x,y,right,bottom));
            }
        }
        return java.util.List.copyOf(out);
    }
    /** The OCR server was unreachable or answered with an error. */
    public static class OcrException extends IOException{public OcrException(String m){super(m);}public OcrException(String m,Throwable c){super(m,c);}}

    private static final Pattern REF=Pattern.compile("<\\|ref\\|>(.*?)<\\|/ref\\|>",Pattern.DOTALL);
    private static final Pattern DET=Pattern.compile("<\\|det\\|>.*?<\\|/det\\|>",Pattern.DOTALL);
    private static final Pattern TOKEN=Pattern.compile("<\\|[^|>]*\\|>");
    private static final Pattern BLANKS=Pattern.compile("\\n[ \\t]*\\n([ \\t]*\\n)+");

    private final Config config;
    private final HttpClient http;
    private final ObjectMapper json=new ObjectMapper();
    private final ObjectNode extra;
    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(OcrService.class);

    @Autowired public OcrService(){this(fromEnvironment());}
    OcrService(Config config){
        this.config=config;
        this.http=HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(7)).build();
        this.extra=parseExtra(config.extraBody());
    }

    public boolean configured(){return config.url()!=null;}
    public String model(){return config.model();}

    /** Sends a data:image/... URI to the OCR server and returns cleaned text. */
    public Result recognize(String dataUri)throws OcrException{return recognize(dataUri,Mode.TEXT);}

    /** The prompt for a mode: SYNTHEOS_OCR_PROMPT for text, SYNTHEOS_OCR_FIGURE_PROMPT for a drawn figure. */
    public String promptFor(Mode mode){return mode==Mode.FIGURE?or(config.figurePrompt(),DEFAULT_FIGURE_PROMPT):or(config.prompt(),"Free OCR.");}

    public Result recognize(String dataUri,Mode mode)throws OcrException{
        if(!configured())throw new IllegalStateException("OCR is not configured");
        ObjectNode body=json.createObjectNode().put("model",config.model()).put("temperature",0).put("max_tokens",2048);
        if(extra!=null)body.setAll(extra.deepCopy());
        ObjectNode msg=body.putArray("messages").addObject().put("role","user");
        var content=msg.putArray("content");
        content.addObject().put("type","image_url").putObject("image_url").put("url",dataUri);
        content.addObject().put("type","text").put("text",promptFor(mode));
        HttpRequest.Builder req;
        try{
            req=HttpRequest.newBuilder(URI.create(endpoint(config.url()))).timeout(config.timeout())
                .header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
        }catch(IllegalArgumentException|IOException e){throw new OcrException("Invalid SYNTHEOS_OCR_URL",e);}
        if(config.key()!=null)req.header("Authorization","Bearer "+config.key());
        HttpResponse<String> res;
        try{res=http.send(req.build(),HttpResponse.BodyHandlers.ofString());}
        catch(InterruptedException e){Thread.currentThread().interrupt();throw new OcrException("OCR request interrupted",e);}
        catch(IOException e){throw new OcrException("OCR server unreachable: "+(e.getMessage()==null?e.getClass().getSimpleName():e.getMessage()),e);}
        if(res.statusCode()/100!=2)throw new OcrException("OCR server returned HTTP "+res.statusCode());
        JsonNode text;
        String finish;
        try{
            JsonNode choice=json.readTree(res.body()).path("choices").path(0);
            text=choice.path("message").path("content");
            finish=choice.path("finish_reason").asText();
        }
        catch(IOException e){throw new OcrException("OCR server returned invalid JSON",e);}
        if ("length".equals(finish)) throw new OcrException("OCR response was truncated");
        if(!text.isTextual())throw new OcrException("OCR response had no text content");
        return new Result(config.model(),clean(text.asText()),mode,regions(text.asText()));
    }

    /** Strips DeepSeek-OCR grounding markup: keeps ref labels, drops det boxes and other special tokens. */
    static String clean(String raw){
        if(raw==null)return "";
        String s=DET.matcher(raw).replaceAll("");
        s=REF.matcher(s).replaceAll(m->java.util.regex.Matcher.quoteReplacement(m.group(1)));
        s=TOKEN.matcher(s.replace("\r\n","\n")).replaceAll("");
        return BLANKS.matcher(s.strip()).replaceAll("\n\n\n");
    }

    private ObjectNode parseExtra(String raw){
        if(raw==null||raw.isBlank())return null;
        try{
            JsonNode n=json.readTree(raw);
            if(n instanceof ObjectNode o)return o;
        }catch(IOException ignored){}
        log.warn("Ignoring SYNTHEOS_OCR_EXTRA_BODY: not a JSON object");
        return null;
    }

    static String endpoint(String base){
        String b=base.strip();
        while(b.endsWith("/"))b=b.substring(0,b.length()-1);
        return b.endsWith("/chat/completions")?b:b+"/chat/completions";
    }

    static Config fromEnvironment(){
        String timeout=setting("SYNTHEOS_OCR_TIMEOUT_SECONDS");
        long seconds=120;
        try{if(timeout!=null)seconds=Math.max(1,Long.parseLong(timeout));}catch(NumberFormatException ignored){}
        return new Config(setting("SYNTHEOS_OCR_URL"),or(setting("SYNTHEOS_OCR_MODEL"),"deepseek-ai/DeepSeek-OCR"),
            setting("SYNTHEOS_OCR_KEY"),or(setting("SYNTHEOS_OCR_PROMPT"),"Free OCR."),Duration.ofSeconds(seconds),setting("SYNTHEOS_OCR_EXTRA_BODY"),or(setting("SYNTHEOS_OCR_FIGURE_PROMPT"),DEFAULT_FIGURE_PROMPT));
    }
    private static String setting(String name){
        String v=System.getenv(name);
        if(v==null||v.isBlank())v=System.getProperty(name);
        return v==null||v.isBlank()?null:v.strip();
    }
    private static String or(String v,String fallback){return v==null?fallback:v;}
}

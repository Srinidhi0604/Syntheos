package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.*;

/** Picks the configured chat model (Gemini first) and sends OpenAI-compatible chat requests with retry, fallback and a usage cap. */
public final class AiProvider {
    /** notes marks the Agnes config of a run from handwritten notes: it gets a larger answer limit and one more try on an empty or damaged answer, and it travels with the run, not with a thread. */
    public record Config(String name,String endpoint,String key,String model,List<String> fallbacks,String problem,boolean notes){
        public Config(String name,String endpoint,String key,String model,List<String> fallbacks,String problem){this(name,endpoint,key,model,fallbacks,problem,false);}
        public boolean gemini(){return name.equals("Gemini");}
        public boolean claude(){return name.equals("Claude");}
        public boolean local(){return endpoint.startsWith("http://127.0.0.1:")||endpoint.startsWith("http://localhost:");}
    }
    public static class AiException extends Exception{public AiException(String message){super(message);}}

    static final String GEMINI_ENDPOINT="https://generativelanguage.googleapis.com/v1beta/openai";
    private static final ObjectMapper MAPPER=new ObjectMapper();
    private static final RestClient CLIENT=client();
    public static java.util.Map<String,Object> quota() throws AiException{
        return java.util.Map.of("usage",GUARD.usage(),"daily",number("GEMINI_MAX_REQUESTS_PER_DAY",200),
            "monthly",number("GEMINI_MONTHLY_BUDGET_USD",5.00),"agnes",AgnesBudget.summary());
    }
    static final AiUsageGuard GUARD=new AiUsageGuard(Path.of("data","ai-usage.json"),
            (int)number("GEMINI_MAX_REQUESTS_PER_DAY",200),number("GEMINI_MONTHLY_BUDGET_USD",5.00),
            number("GEMINI_PRICE_INPUT_PER_M",0.25),number("GEMINI_PRICE_OUTPUT_PER_M",1.50));
    private static final System.Logger LOG=System.getLogger(AiProvider.class.getName());
    /** Agnes ran out of room at limits up to 4,000: answers came back empty or cut off. Same floor as the Claude path. Only tokens actually written are billed. */
    private static final int NOTES_TOKENS=16000;
    /** 3.0-pro thinks before it answers and allows 256K out, so a thinking run gets twice the room. */
    private static final int PRO_TOKENS=32000;
    private AiProvider(){}

    /** Agnes models by job. Prices and the probe behind these choices: docs/agnes-models.md. 3.0-pro is cheaper and has more output room than 2.5-pro, which stays only as the failover. */
    static String agnesCheap(){return or(env("SYNTHEOS_AGNES_MODEL"),"agnes-3.0-flash");}
    static String agnesHeavy(){return or(env("SYNTHEOS_AGNES_HEAVY_MODEL"),"agnes-3.0-pro");}
    private static List<String> agnesFallbacks(String primary){
        List<String> out=new ArrayList<>();
        for(String m:List.of(or(env("SYNTHEOS_AGNES_FALLBACK_MODEL"),"agnes-2.5-pro"),"agnes-3.0-flash"))if(!m.equals(primary)&&!out.contains(m))out.add(m);
        return out;
    }
    /** Agnes for the long, reasoning jobs (runs from notes, dossier review, report, verdict). notes=true gives it thinking, room and one more try. Its own key, or the app's Agnes key when there is one. */
    public static Config heavyAgnes(){
        String key=or(env("SYNTHEOS_NOTES_AGNES_KEY"),env("AGNES_API_KEY"));
        return heavyAgnes(key,key.isBlank()?"No Agnes key is set, so the agent cannot run on notes. Download still works.":"");
    }
    static Config heavyAgnes(String key,String problem){String m=agnesHeavy();return new Config("Agnes","https://apihub.agnes-ai.com/v1",key,m,agnesFallbacks(m),problem,true);}
    public static Config notesAgnes(){return heavyAgnes();}
    /** The heavy-job version of c: an ordinary Agnes config moves to the heavy model with thinking and room; anything else (Gemini, Claude, a fake) is returned unchanged. */
    public static Config heavyFor(Config c){
        if(c==null||!c.name().equals("Agnes")||c.notes())return c;
        String m=agnesHeavy();
        return new Config(c.name(),c.endpoint(),c.key(),m,agnesFallbacks(m),c.problem(),true);
    }
    private static Config agnes(String key,String problem){String m=agnesCheap();return new Config("Agnes","https://apihub.agnes-ai.com/v1",key,m,agnesFallbacks(m),problem);}

    /** The active provider, or null when no model is configured. SYNTHEOS_PROVIDER=agnes or claude picks that one; otherwise Gemini, OpenRouter, OpenAI/local endpoint. */
    public static Config resolve(){
        String agnes=env("AGNES_API_KEY");
        if(!agnes.isBlank() && "agnes".equalsIgnoreCase(env("SYNTHEOS_PROVIDER")))
            return agnes(agnes,"");
        if("claude".equalsIgnoreCase(env("SYNTHEOS_PROVIDER")))// the SDK finds the key or `ant auth login` profile itself
            return new Config("Claude","https://api.anthropic.com",env("ANTHROPIC_API_KEY"),or(env("CLAUDE_MODEL"),"claude-opus-5-6"),List.of(),"");
        String gemini=env("GEMINI_API_KEY");
        if(!gemini.isBlank())return gemini(gemini);
        String router=env("OPENROUTER_API_KEY");
        if(!router.isBlank()||setting("OPENROUTER_PROVIDER","provider").equalsIgnoreCase("openrouter"))
            return new Config("OpenRouter","https://openrouter.ai/api/v1",router,or(setting("OPENROUTER_MODEL","model"),"nvidia/nemotron-3.5-super-vl:free"),List.of("openrouter/free"),router.isBlank()?"OpenRouter API key missing":"");
        String key=env("OPENAI_API_KEY"),base=setting("OPENAI_BASE_URL","baseUrl");
        if(key.isBlank()&&base.isBlank())return null;
        String endpoint=or(base,"https://api.openai.com/v1");
        return new Config(base.isBlank()?"OpenAI":"Local model",endpoint,key,or(setting("OPENAI_MODEL","model"),"gpt-4o-mini"),List.of(),"");
    }
    /** Hands-free asks Agnes first and Gemini second, whichever keys exist. With neither, or when Claude is chosen, it uses the app's own provider. */
    public static List<Config> handsFree(){return handsFree(env("AGNES_API_KEY"),env("GEMINI_API_KEY"),env("SYNTHEOS_PROVIDER"),resolve());}
    static List<Config> handsFree(String agnes,String gemini,String chosen,Config own){
        List<Config> out=new ArrayList<>();
        if(!"claude".equalsIgnoreCase(chosen)){
            if(!agnes.isBlank())out.add(new Config("Agnes","https://apihub.agnes-ai.com/v1",agnes,agnesCheap(),List.of(),""));// no model fallbacks: Gemini is the fallback
            if(!gemini.isBlank())out.add(gemini(gemini));
        }
        if(out.isEmpty()&&own!=null)out.add(own);
        return out;
    }
    private static Config gemini(String key){return new Config("Gemini",GEMINI_ENDPOINT,key,or(env("GEMINI_MODEL"),"gemini-3.1-flash-lite"),List.of(or(env("GEMINI_FALLBACK_MODEL"),"gemini-flash-latest")),"");}
    /** Extra system-prompt text that only the Claude path gets, for long written reports. */
    public static String reportDetail(){return reportDetail(resolve());}
    public static String reportDetail(Config c){return c!=null&&c.claude()?" "+ClaudeChat.FULL_DETAIL:"";}
    public static boolean configured(){Config c=resolve();return c!=null&&c.problem().isBlank();}

    /** Sends one chat request and returns the assistant text. schema may be null for free text. */
    public static String chat(Config c,String system,String user,String schemaName,Map<String,Object> schema,int maxTokens)throws AiException{
        if(c==null)throw new AiException("no AI model configured");
        if(!c.problem().isBlank())throw new AiException(c.problem());
        if(c.claude())return ClaudeChat.chat(c.model(),system,user,schemaName,schema,maxTokens);
        List<String> models=new ArrayList<>();models.add(c.model());models.addAll(c.fallbacks());
        String reason="no response";boolean jsonObjectOnly=false;
        // before() is a rate gate (one unit per logical call, whatever the retry policy does); record() is a cost ledger (one per billed response).
        if(c.gemini())GUARD.before();
        boolean agnes=c.name().equals("Agnes");
        if(agnes)try{AgnesBudget.ensure(0);}catch(IllegalStateException over){throw new AiException(over.getMessage());}
        for(String model:models){
            for(int attempt=0;attempt<2;attempt++){
                if(Thread.currentThread().isInterrupted())throw new AiException("the call was cancelled");// a retry could still be sent and billed
                try{
                    Map<String,Object> body=new LinkedHashMap<>();
                    body.put("model",model);body.put("temperature",0);body.put("max_tokens",c.notes()?Math.max(maxTokens,model.contains("3.0-pro")?PRO_TOKENS:NOTES_TOKENS):maxTokens);
                    body.put("messages",List.of(Map.of("role","system","content",system),Map.of("role","user","content",user)));
                    if(schema!=null)body.put("response_format",jsonObjectOnly?Map.of("type","json_object"):Map.of("type","json_schema","json_schema",Map.of("name",schemaName,"strict",true,"schema",schema)));
                    if(c.name().equals("OpenRouter"))body.put("reasoning",Map.of("enabled",false));
                    else if(c.gemini())body.put("reasoning_effort","low");// hidden thinking otherwise eats the answer budget
                    else if(c.local())body.put("reasoning_effort","none");
                    else if(c.name().equals("Agnes")&&!c.notes())body.put("chat_template_kwargs",Map.of("enable_thinking",false));// probed 2026-12-29: turns thinking off on 3.0-pro, 3.0-flash and 2.5-pro; reasoning_effort "none" is a 422 on 2.5-pro
                    RestClient.RequestBodySpec request=CLIENT.post().uri(c.endpoint()+"/chat/completions").contentType(MediaType.APPLICATION_JSON);
                    if(!c.key().isBlank())request.header("Authorization","Bearer "+c.key());
                    if(c.name().equals("OpenRouter"))request.header("X-Title","EvidenceLab Research");
                    ProviderLedger.count(c.name(),null);
                    JsonNode root=MAPPER.readTree(request.body(body).retrieve().body(String.class));
                    if(root!=null)ProviderLedger.count(c.name(),root);
                    if(c.gemini()){JsonNode usage=root.path("usage");long in=usage.path("prompt_tokens").asLong(),total=usage.path("total_tokens").asLong();GUARD.record(in,Math.max(0,total-in));}
                    if(agnes)try{AgnesBudget.chat(model,root.path("usage"));}catch(IllegalStateException unmetered){LOG.log(System.Logger.Level.WARNING,unmetered.getMessage());}// the call is already paid for; a ledger fault must not discard its answer
                    String text=root.path("choices").path(0).path("message").path("content").asText("");
                    if(c.notes()&&(text.isBlank()||schema!=null&&damaged(text))){reason=model+" returned "+(text.isBlank()?"an empty":"a damaged")+" answer";continue;}// worth asking once more
                    if(!text.isBlank())return text;
                    reason=model+" returned an empty answer";break;
                }catch(RestClientResponseException ex){
                    int code=ex.getStatusCode().value();
                    if(c.gemini()){try{JsonNode usage=MAPPER.readTree(ex.getResponseBodyAsString()).path("usage");if(usage.isObject()){long in=usage.path("prompt_tokens").asLong(),total=usage.path("total_tokens").asLong();GUARD.record(in,Math.max(0,total-in));}}catch(AiException guard){throw guard;}catch(Exception notJson){/* no usage block: record nothing */}}
                    String error=ex.getResponseBodyAsString().toLowerCase(Locale.ROOT);// Gemini answers a bad key with HTTP 400
                    LOG.log(System.Logger.Level.WARNING,c.name()+" HTTP "+code+" on "+model+" for "+(schemaName==null?"text":schemaName)+": "+error.replaceAll("\\s+"," ").substring(0,Math.min(300,error.replaceAll("\\s+"," ").length())));
                    if(code==401||code==403||error.contains("api key")||error.contains("api_key"))throw new AiException(c.name()+" API key rejected (HTTP "+code+")");
                    if(code==400&&schema!=null&&!jsonObjectOnly){jsonObjectOnly=true;reason=model+" rejected the JSON schema";continue;}
                    if(code==404){reason=model+" not found for this key";break;}
                    reason=code==429?c.name()+" rate limit reached ("+model+")":c.name()+" HTTP "+code+" ("+model+")";
                    if(code!=429&&code<500)throw new AiException(reason);
                    if(attempt==0)sleep();
                }catch(AiException ex){throw ex;// guard failures must surface, not be retried
                }catch(org.springframework.web.client.ResourceAccessException ex){// timeout or dropped connection: worth one more try
                    reason=model+" unreachable: "+(ex.getCause()==null?"connection failed":ex.getCause().getClass().getSimpleName());
                    if(attempt==0)sleep();
                }catch(Exception ex){reason=model+" unavailable: "+ex.getClass().getSimpleName();break;}
            }
        }
        throw new AiException(reason);
    }

    static String setting(String env,String property){String value=env(env);if(!value.isBlank())return value;try{Properties p=new Properties();try(var in=Files.newInputStream(Path.of("data","ai.properties"))){p.load(in);}return p.getProperty(property,"");}catch(Exception ignored){return "";/* no data/ai.properties: every setting then comes from the environment */}}
    private static boolean damaged(String json){try{return MAPPER.readTree(json).isMissingNode();}catch(Exception e){return true;}}
    private static String env(String name){String v=System.getenv(name);return v==null?"":v.trim();}
    private static String or(String v,String fallback){return v==null||v.isBlank()?fallback:v;}
    private static double number(String name,double fallback){try{return Double.parseDouble(env(name));}catch(Exception e){return fallback;}}
    private static void sleep(){try{Thread.sleep(2000);}catch(InterruptedException e){Thread.currentThread().interrupt();}}
    private static RestClient client(){var factory=new org.springframework.http.client.JdkClientHttpRequestFactory(java.net.http.HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build());factory.setReadTimeout(Duration.ofSeconds(300));return RestClient.builder().requestFactory(factory).build();}
}

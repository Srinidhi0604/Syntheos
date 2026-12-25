package dev.litreview.service;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.errors.*;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.*;
import java.time.Duration;
import java.util.Map;
import java.util.stream.Collectors;

/** Claude path for AiProvider.chat, through the Anthropic SDK (it retries 429/5xx itself). */
final class ClaudeChat {
    private static final System.Logger LOG=System.getLogger(ClaudeChat.class.getName());
    private static AnthropicClient client;
    private ClaudeChat(){}

    // Opus 5.6 runs slightly over stated limits (prompting guide: "Word or character limits"). It only acts when a prompt sets a limit.
    static final String LIMITS="When you're given a maximum word or character count, by the user or in these instructions, aim for about 70% of it, because your replies come out longer than you estimate. When you edit the user's own text or write a piece for a form or application, stay just under the limit instead. A limit given with one request covers only that reply, and one set for the whole conversation holds for later replies until the user asks for something longer. Go over a limit rather than leave out safety information.";
    // Opus 5.6 can be too terse for detailed written work (prompting guide: "Full detail in written work"). Used by ReportWriter only.
    static final String FULL_DETAIL="Do not set yourself a word, page or item target. Keep each point tight, but never shorten the work by leaving points out: the reader uses it as the full record and will not re-read the sources, so anything omitted is lost to them. Keep any summary short and let the body run as long as the material needs.";

    // Credentials: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
    private static synchronized AnthropicClient client(){
        if(client==null)client=AnthropicOkHttpClient.builder().fromEnv().timeout(Duration.ofSeconds(300)).build();
        return client;
    }

    static String chat(String model,String system,String user,String schemaName,Map<String,Object> schema,int maxTokens)throws AiProvider.AiException{
        // Thinking cannot be turned off on Opus 5.6 and counts toward max_tokens, so leave headroom. Medium is the model's default effort.
        BetaOutputConfig.Builder output=BetaOutputConfig.builder().effort(BetaOutputConfig.Effort.MEDIUM);
        if(schema!=null){
            BetaJsonOutputFormat.Schema.Builder s=BetaJsonOutputFormat.Schema.builder();
            schema.forEach((k,v)->s.putAdditionalProperty(k,JsonValue.from(v)));
            output.format(BetaJsonOutputFormat.builder().schema(s.build()).build());
        }
        MessageCreateParams params=MessageCreateParams.builder()
                .model(model).maxTokens(Math.max(maxTokens,16000)).system(system+"\n\n"+LIMITS).addUserMessage(user)
                .outputConfig(output.build())
                .fallbacksDefault().addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01)// a safety decline is retried on a fallback model
                .build();
        String what=schemaName==null?"text":schemaName,reason="no response";
        for(int attempt=0;attempt<2;attempt++){
            BetaMessage m;
            try{m=client().beta().messages().create(params);}
            catch(UnauthorizedException|PermissionDeniedException ex){throw new AiProvider.AiException("Claude API key rejected (HTTP "+ex.statusCode()+")");}
            catch(NoCredentialsException|CredentialResolutionException ex){throw new AiProvider.AiException("Claude credentials missing: set ANTHROPIC_API_KEY or run `ant auth login`");}
            catch(RateLimitException ex){throw new AiProvider.AiException("Claude rate limit reached ("+model+")");}
            catch(NotFoundException ex){throw new AiProvider.AiException(model+" not found for this key");}
            catch(AnthropicServiceException ex){LOG.log(System.Logger.Level.WARNING,"Claude HTTP "+ex.statusCode()+" on "+model+" for "+what+": "+ex.getMessage());throw new AiProvider.AiException("Claude HTTP "+ex.statusCode()+" ("+model+")");}
            catch(AnthropicException ex){throw new AiProvider.AiException(model+" unreachable: "+ex.getClass().getSimpleName());}
            String stop=m.stopReason().map(Object::toString).orElse("");
            if(stop.equals("schema_enforcement_failed")){reason=model+" could not match the "+what+" schema";continue;}// discard; a resend can succeed
            if(stop.equals("refusal"))throw new AiProvider.AiException("Claude declined the request ("+what+")");
            if(stop.equals("max_tokens"))throw new AiProvider.AiException(model+" ran out of output tokens ("+what+")");
            String text=m.content().stream().flatMap(b->b.text().stream()).map(BetaTextBlock::text).collect(Collectors.joining());
            if(!text.isBlank())return text;
            reason=model+" returned an empty answer";
        }
        throw new AiProvider.AiException(reason);
    }
}

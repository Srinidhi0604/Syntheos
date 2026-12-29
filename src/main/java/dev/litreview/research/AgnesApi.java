package dev.litreview.research;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import com.fasterxml.jackson.databind.*;

public final class AgnesApi {
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final HttpClient HTTP=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    /** Read on every call, so a key set after startup still applies. */
    private static String key(){String k=System.getenv("AGNES_API_KEY");return k==null?"":k.trim();}
    public static boolean ready(){return !key().isBlank();}
    public static JsonNode post(String path,Object body)throws Exception{
        return send("/v1"+path,body);
    }
    public static JsonNode send(String path,Object body)throws Exception {
        if(!ready())throw new IllegalStateException("Agnes is not configured.");
        var request=HttpRequest.newBuilder(URI.create("https://apihub.agnes-ai.com"+path))
            .header("Authorization","Bearer "+key()).header("Content-Type","application/json")
            .timeout(Duration.ofSeconds(path.endsWith("systemone")?20:path.contains("/images/")?360:120));// Agnes advises 60 to 360 seconds for an image
        if(body!=null)request.POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        String counter=body==null?"Agnes polling":"Agnes media/API";
        dev.litreview.service.ProviderLedger.count(counter,null);
        var response=HTTP.send(request.build(),HttpResponse.BodyHandlers.ofString());
        var data=JSON.readTree(response.body());
        if(response.statusCode()/100!=2){
            String code=data.path("code").asText(data.path("error").path("code").asText(""));
            throw new IllegalStateException(switch(code){
                case "video_queue_full" -> "Agnes video queue is full. No job started. Retry later or create a storyboard.";
                case "insufficient_user_quota" -> "Agnes has no remaining quota for this model.";
                default -> "Agnes request failed (HTTP "+response.statusCode()+").";
            });
        }
        if(data!=null)dev.litreview.service.ProviderLedger.count(counter,data);
        if(data!=null&&path.endsWith("systemone"))dev.litreview.service.AgnesBudget.charge(dev.litreview.service.AgnesBudget.systemOne(data.path("usage").path("input_tokens").asLong()));
        return data;
    }
}

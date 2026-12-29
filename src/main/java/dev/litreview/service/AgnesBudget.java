package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.file.Path;
import java.util.Map;

/** What Agnes calls cost and a monthly ceiling on them. List prices, so a trial price of $0 only ever makes the real bill lower. Source and date: docs/agnes-models.md. */
public final class AgnesBudget {
    private AgnesBudget(){}
    private static final AiUsageGuard GUARD=new AiUsageGuard(Path.of("data","agnes-usage.json"),Integer.MAX_VALUE,limit(),0,0);

    public static double limit(){try{return Double.parseDouble(System.getenv("SYNTHEOS_AGNES_MONTHLY_BUDGET_USD").trim());}catch(Exception e){return 20.00;}}

    /** Per million tokens: input, cached input, output. A model not listed is priced like the dearest one, so an unknown never looks free. */
    static double[] tokenPrice(String model){
        return switch(model){
            case "agnes-3.0-pro"->new double[]{0.10,0.01,0.30};
            case "agnes-3.0-flash","agnes-2.5-flash"->new double[]{0.05,0.005,0.15};
            default->new double[]{0.45,0.045,0.90};
        };
    }
    public static double chat(String model,long promptTokens,long cachedTokens,long completionTokens){
        double[] p=tokenPrice(model);long cached=Math.min(Math.max(cachedTokens,0),Math.max(promptTokens,0));
        return ((promptTokens-cached)*p[0]+cached*p[1]+completionTokens*p[2])/1e6;
    }
    public static double image(String size){return switch(size){case "1K"->0.010;case "2K"->0.018;case "3K"->0.021;default->0.024;};}
    public static double video(String model,int seconds,String size){
        double perSecond=model.endsWith("flash")?0.025:switch(size){case "1080P","1K"->0.040;case "2K"->0.055;default->0.025;};
        return perSecond*seconds;
    }
    /** Sys1 bills input only, at $0.03 per million. */
    public static double systemOne(long inputTokens){return inputTokens*0.03/1e6;}

    /** Throws when this item would take the month past the ceiling. Unchecked so media code that already handles IllegalStateException shows the message. */
    public static void ensure(double usd){
        try{GUARD.ensureRoom(usd);}catch(AiProvider.AiException e){throw new IllegalStateException("Agnes "+e.getMessage());}
    }
    public static void charge(double usd){
        try{GUARD.charge(usd);}catch(AiProvider.AiException e){throw new IllegalStateException("Agnes "+e.getMessage());}
    }
    /** Charges a chat response from its usage block. */
    public static void chat(String model,JsonNode usage){
        charge(chat(model,usage.path("prompt_tokens").asLong(),usage.path("prompt_tokens_details").path("cached_tokens").asLong(),usage.path("completion_tokens").asLong()));
    }
    public static Map<String,Object> summary()throws AiProvider.AiException{
        return Map.of("spentUsd",GUARD.usage().spentUsdThisMonth,"budgetUsd",limit());
    }
}

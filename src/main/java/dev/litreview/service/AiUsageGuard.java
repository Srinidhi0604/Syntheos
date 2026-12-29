package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.function.Supplier;

/** Stops Gemini calls once a daily request cap or an estimated monthly spend is reached. Persists to a small JSON file. */
public class AiUsageGuard {
    public static class Usage {public String day="",month="";public int requestsToday,requestsThisMonth;public double spentUsdThisMonth;}
    private final JsonStore store=new JsonStore(new ObjectMapper(),true);
    private final Path file;private final int maxPerDay;private final double monthlyBudget,priceIn,priceOut;
    private final Supplier<LocalDate> today;private final ObjectMapper mapper=new ObjectMapper();
    public AiUsageGuard(Path file,int maxPerDay,double monthlyBudget,double priceInPerM,double priceOutPerM){this(file,maxPerDay,monthlyBudget,priceInPerM,priceOutPerM,LocalDate::now);}
    public AiUsageGuard(Path file,int maxPerDay,double monthlyBudget,double priceInPerM,double priceOutPerM,Supplier<LocalDate> today){this.file=file;this.maxPerDay=maxPerDay;this.monthlyBudget=monthlyBudget;this.priceIn=priceInPerM;this.priceOut=priceOutPerM;this.today=today;}

    /** Rate gate: call once per logical AI operation (not per retry). Throws when a limit is reached, otherwise counts the request. */
    public synchronized void before()throws AiProvider.AiException{
        Usage u=load();
        if(u.requestsToday>=maxPerDay)throw new AiProvider.AiException("Gemini daily cap reached ("+u.requestsToday+" of "+maxPerDay+" requests today)");
        if(u.spentUsdThisMonth>=monthlyBudget)throw new AiProvider.AiException(String.format("Gemini monthly budget reached ($%.2f of $%.2f estimated)",u.spentUsdThisMonth,monthlyBudget));
        u.requestsToday++;u.requestsThisMonth++;save(u);
    }
    /** Cost ledger: call once per billed response with its token counts (output includes thinking tokens). */
    public synchronized void record(long inputTokens,long outputTokens)throws AiProvider.AiException{Usage u=load();u.spentUsdThisMonth+=inputTokens/1e6*priceIn+outputTokens/1e6*priceOut;save(u);}
    /** Refuses a priced item (an image, a video, a call) that would take the month past its budget. */
    public synchronized void ensureRoom(double usd)throws AiProvider.AiException{
        Usage u=load();
        if(u.spentUsdThisMonth+usd>monthlyBudget)throw new AiProvider.AiException(String.format("monthly budget reached ($%.2f of $%.2f estimated)",u.spentUsdThisMonth,monthlyBudget));
    }
    /** Adds one priced item to the month's spend. */
    public synchronized void charge(double usd)throws AiProvider.AiException{Usage u=load();u.spentUsdThisMonth+=usd;u.requestsToday++;u.requestsThisMonth++;save(u);}
    public synchronized Usage usage()throws AiProvider.AiException{return load();}

    private Usage load()throws AiProvider.AiException{
        Usage u;
        if(!Files.exists(file))u=new Usage();
        else try{u=store.read(file,Usage.class);}
        catch(Exception e){throw new AiProvider.AiException("Cannot read the AI usage counter at "+file+". Delete it to reset the cap deliberately.");}
        LocalDate now=today.get();String day=now.toString(),month=day.substring(0,7);
        if(!month.equals(u.month)){u.month=month;u.requestsThisMonth=0;u.spentUsdThisMonth=0;}
        if(!day.equals(u.day)){u.day=day;u.requestsToday=0;}
        return u;
    }
    private void save(Usage u)throws AiProvider.AiException{
        // A lost counter write means an uncapped bill. Fail the call instead: the user can
        // delete data/ai-usage.json to reset the cap on purpose, but must not blow the budget
        // because the disk was full.
        try{
            store.write(file,u);
        }catch(Exception e){throw new AiProvider.AiException("Cannot write the AI usage counter at "+file+": "+e.getMessage());}
    }
}

package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.function.Supplier;

/** Stops Gemini calls once a daily request cap or an estimated monthly spend is reached. Persists to a small JSON file. */
public class AiUsageGuard {
    public static class Usage {public String day="",month="";public int requestsToday,requestsThisMonth;public double spentUsdThisMonth;}
    private final Path file;private final int maxPerDay;private final double monthlyBudget,priceIn,priceOut;
    private final Supplier<LocalDate> today;private final ObjectMapper mapper=new ObjectMapper();
    public AiUsageGuard(Path file,int maxPerDay,double monthlyBudget,double priceInPerM,double priceOutPerM){this(file,maxPerDay,monthlyBudget,priceInPerM,priceOutPerM,LocalDate::now);}
    public AiUsageGuard(Path file,int maxPerDay,double monthlyBudget,double priceInPerM,double priceOutPerM,Supplier<LocalDate> today){this.file=file;this.maxPerDay=maxPerDay;this.monthlyBudget=monthlyBudget;this.priceIn=priceInPerM;this.priceOut=priceOutPerM;this.today=today;}

    /** Call before each request: throws when a limit is reached, otherwise counts the request. */
    public synchronized void before()throws AiProvider.AiException{
        Usage u=load();
        if(u.requestsToday>=maxPerDay)throw new AiProvider.AiException("Gemini daily cap reached ("+u.requestsToday+" of "+maxPerDay+" requests today)");
        if(u.spentUsdThisMonth>=monthlyBudget)throw new AiProvider.AiException(String.format("Gemini monthly budget reached ($%.2f of $%.2f estimated)",u.spentUsdThisMonth,monthlyBudget));
        u.requestsToday++;u.requestsThisMonth++;save(u);
    }
    /** Call after a successful response with its token counts (output includes thinking tokens). */
    public synchronized void record(long inputTokens,long outputTokens){Usage u=load();u.spentUsdThisMonth+=inputTokens/1e6*priceIn+outputTokens/1e6*priceOut;save(u);}
    public synchronized Usage usage(){return load();}

    private Usage load(){
        Usage u;try{u=Files.exists(file)?mapper.readValue(file.toFile(),Usage.class):new Usage();}catch(Exception e){u=new Usage();}
        LocalDate now=today.get();String day=now.toString(),month=day.substring(0,7);
        if(!month.equals(u.month)){u.month=month;u.requestsThisMonth=0;u.spentUsdThisMonth=0;}
        if(!day.equals(u.day)){u.day=day;u.requestsToday=0;}
        return u;
    }
    private void save(Usage u){try{Files.createDirectories(file.toAbsolutePath().getParent());mapper.writerWithDefaultPrettyPrinter().writeValue(file.toFile(),u);}catch(Exception ignored){/* a lost counter write must not break research */}}
}

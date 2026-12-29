package dev.litreview.service;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/** Asks the Hands-free providers in turn, five seconds a try. Both services sometimes stall on one request and answer the next in a second or two, so a fresh try beats a long wait. Once the backup has stepped in it goes first for ten minutes, so later commands skip the wait. */
public final class DirectivePlanner {
    public interface Call{String ask(AiProvider.Config provider)throws Exception;}
    /** Turns an answer into a plan, or throws when the answer cannot be used. */
    public interface Check<T>{T read(String answer)throws Exception;}
    public record Answer<T>(T plan,String provider){}

    static final long PREFER_BACKUP_MS=600_000,TRY_MS=5_000,ALONE_MS=24_000;
    /** Four tries stay inside the 25 seconds the browser waits. */
    static final int TRIES=4;
    private static final System.Logger LOG=System.getLogger(DirectivePlanner.class.getName());
    private static final ExecutorService CALLS=Executors.newCachedThreadPool(r->{Thread t=new Thread(r,"hands-free-planner");t.setDaemon(true);return t;});
    private final Supplier<List<AiProvider.Config>> providers;
    private final long tryMs;
    private final LongSupplier clockMs;
    private volatile long backupUntil=Long.MIN_VALUE;

    public DirectivePlanner(){this(AiProvider::handsFree,TRY_MS,()->System.nanoTime()/1_000_000);}
    DirectivePlanner(Supplier<List<AiProvider.Config>> providers,long tryMs,LongSupplier clockMs){this.providers=providers;this.tryMs=tryMs;this.clockMs=clockMs;}

    /** rejected names the provider whose plan the page could not run, or is null. It is skipped when there is another one. */
    public <T> Answer<T> plan(String rejected,Call call,Check<T> check)throws AiProvider.AiException{
        List<AiProvider.Config> order=new ArrayList<>(providers.get());
        AiProvider.Config first=order.isEmpty()?null:order.get(0);
        if(order.size()>1&&clockMs.getAsLong()<backupUntil)order.add(order.remove(0));
        boolean alone=order.size()==1;// no backup to turn to: one call gets nearly the whole wait
        boolean firstFailed=!alone&&first!=null&&first.name().equals(rejected);
        if(!alone)order.removeIf(c->c.name().equals(rejected));
        for(int i=0;i<(order.isEmpty()?0:alone?1:TRIES);i++){
            AiProvider.Config provider=order.get(i%order.size());
            Future<String> pending=CALLS.submit(()->call.ask(provider));
            String reason;
            try{
                T plan=check.read(pending.get(alone?ALONE_MS:tryMs,TimeUnit.MILLISECONDS));
                if(provider==first)backupUntil=Long.MIN_VALUE;
                else if(firstFailed)backupUntil=clockMs.getAsLong()+PREFER_BACKUP_MS;
                return new Answer<>(plan,provider.name());
            }catch(TimeoutException slow){reason="no answer in time";
            }catch(ExecutionException failed){reason=failed.getCause() instanceof AiProvider.AiException e?e.getMessage():failed.getCause().getClass().getSimpleName();
            }catch(InterruptedException stop){Thread.currentThread().interrupt();throw new AiProvider.AiException("planning was interrupted");
            }catch(Exception unusable){reason="unusable plan";
            }finally{pending.cancel(true);}
            if(provider==first)firstFailed=true;
            LOG.log(System.Logger.Level.WARNING,"Hands-free: "+provider.name()+" gave no plan: "+reason);
        }
        throw new AiProvider.AiException("no provider returned a plan");
    }
}

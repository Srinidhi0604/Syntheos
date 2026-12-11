import dev.litreview.service.AiProvider;
import dev.litreview.service.AiUsageGuard;
import java.nio.file.Files;
import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicReference;

public class AiUsageGuardCheck {
    public static void main(String[] args)throws Exception{
        var file=Files.createTempDirectory("guard").resolve("usage.json");
        var day=new AtomicReference<>(LocalDate.of(2026,12,7));
        var guard=new AiUsageGuard(file,2,1.00,1.0,10.0,day::get);
        guard.before();guard.before();
        expectBlocked(guard,"daily cap");
        day.set(LocalDate.of(2026,12,8));
        guard.before();
        guard.record(0,100_000);// 0.1M output tokens at $10/M = $1.00, reaching the budget
        expectBlocked(guard,"monthly budget");
        day.set(LocalDate.of(2027,1,1));
        guard.before();
        if(guard.usage().spentUsdThisMonth!=0||guard.usage().requestsToday!=1)throw new AssertionError("Counters did not reset for the new month");
        System.out.println("PASS: Gemini usage guard enforces daily cap and monthly budget, and resets");
    }
    private static void expectBlocked(AiUsageGuard guard,String what){
        try{guard.before();}catch(AiProvider.AiException e){if(!e.getMessage().contains(what))throw new AssertionError("Wrong reason: "+e.getMessage());return;}
        throw new AssertionError("Expected "+what+" to block the request");
    }
}

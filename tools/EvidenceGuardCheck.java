import dev.litreview.service.LlmExtractionService;
public class EvidenceGuardCheck {
    public static void main(String[] args){
        var service=new LlmExtractionService();
        var fields=service.extract("10.1234/test","This study measured accuracy.","","","","","");
        if(fields.size()!=5)throw new AssertionError("Five fields required");
        for(var field:fields)if(!field.getEvidence().isBlank())throw new AssertionError("Fabricated quote accepted");
        if(!fields.get(0).getValue().contains("No verifiable"))throw new AssertionError("Unbacked claim accepted");
        if(!fields.get(1).getValue().contains("No verifiable"))throw new AssertionError("Claim with empty evidence accepted");
        System.out.println("PASS: invented evidence and claims with empty evidence rejected");
    }
}

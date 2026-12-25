package dev.litreview.research;

import dev.litreview.model.*;
import dev.litreview.service.AiProvider;
import org.junit.jupiter.api.Test;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class VerdictJudgeTest {
    private static final String QUOTE="The change lowered the melting temperature.";
    private static List<Paper> papers(int n){List<Paper> out=new ArrayList<>();for(int i=0;i<n;i++){Paper p=new Paper("Study "+i,"Heimlich, A","2024","10.1/"+i);p.setAbstractText("Background. "+QUOTE+" More text.");out.add(p);}return out;}
    private static String answer(String... stances){StringBuilder b=new StringBuilder("{\"papers\":[");for(int i=0;i<stances.length;i++)b.append(i==0?"":",").append("{\"number\":").append(i).append(",\"stance\":\"").append(stances[i]).append("\",\"quote\":\"").append(QUOTE).append("\"}");return b.append("]}").toString();}
    private static Verdict judge(String... stances){return new VerdictJudge((s,u,n,schema,max)->answer(stances)).judge("H",papers(stances.length),null,"agnes");}

    @Test void fixedRulesPickAllFourVerdicts(){
        assertEquals("supported",judge("supports","supports","silent").result);
        assertEquals("contradicted",judge("contradicts","contradicts").result);
        assertEquals("mixed",judge("supports","contradicts").result);
        assertEquals("insufficient",judge("supports","silent").result);
        assertEquals("insufficient",judge("silent").result);
        assertEquals("2 papers support it and none contradict it.",judge("supports","supports").reason);
    }
    @Test void aQuoteThatIsNotInThePaperDoesNotCount(){
        var v=new VerdictJudge((s,u,n,schema,max)->answer("supports","supports").replaceFirst("lowered","doubled")).judge("H",papers(2),null,"agnes");
        assertEquals("insufficient",v.result);assertEquals(1,v.unverified);assertEquals("unverified",v.papers.get(0).stance);assertEquals("",v.papers.get(0).quote);
    }
    @Test void aPreprintAndItsPublishedVersionCountOnce(){
        var two=papers(2);two.get(1).setTitle("STUDY 0.");
        var v=new VerdictJudge((s,u,n,schema,max)->answer("supports","supports")).judge("H",two,null,"agnes");
        assertEquals(1,v.supports);assertEquals("insufficient",v.result);
    }
    @Test void unansweredPapersGiveNoVerdictInsteadOfAWrongOne(){
        var v=new VerdictJudge((s,u,n,schema,max)->{throw new AiProvider.AiException("down");}).judge("H",papers(3),null,"agnes");
        assertEquals("unavailable",v.result);
        var part=new VerdictJudge((s,u,n,schema,max)->answer("supports","supports")).judge("H",papers(3),null,"agnes");
        assertEquals("unavailable",part.result,"nobody can say none contradict it while one is unread");
    }
}

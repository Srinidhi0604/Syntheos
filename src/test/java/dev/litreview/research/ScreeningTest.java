package dev.litreview.research;

import dev.litreview.model.*;
import org.junit.jupiter.api.Test;
import java.util.*;
import java.util.regex.*;

import static org.junit.jupiter.api.Assertions.*;

class ScreeningTest {
    private static List<Paper> papers(int n){List<Paper> out=new ArrayList<>();for(int i=0;i<n;i++){var p=new Paper("Study "+i,"A","2024","10.1/"+i);p.setAbstractText("Abstract "+i);out.add(p);}return out;}
    /** Even-numbered papers pass the batch screener, odd ones fail it. */
    private static final Model BATCH=(s,u,n,schema,max)->{
        StringBuilder b=new StringBuilder("{\"papers\":[");
        for(Matcher m=Pattern.compile("(?m)^(\\d+)\\. ").matcher(u);m.find();)
            b.append(b.charAt(b.length()-1)=='['?"":",").append("{\"index\":").append(m.group(1)).append(",\"verdicts\":[\"").append(Integer.parseInt(m.group(1))%2==0?"yes":"no").append("\"]}");
        return b.append("]}").toString();
    };
    private static RunReport.Decision decision(String title,String verdict){var d=new RunReport.Decision();d.title=title;d.verdicts.add(verdict);d.method="Second";if(!verdict.equals("yes"))d.excludedBy="A";return d;}

    @Test void theSecondScreenerReadsOnlyWhatPassedAndTheTwoAreBothKept()throws Exception{
        var asked=new ArrayList<String>();
        Screening.Second second=(q,list,criteria,max)->{
            list.forEach(p->asked.add(p.getTitle()));
            var rows=new ArrayList<RunReport.Decision>();
            for(var p:list)rows.add(decision(p.getTitle(),p.getTitle().equals("Study 0")?"no":"yes"));
            return new Screening.Result(list,criteria,rows);
        };
        var result=new Screening(BATCH,second).screen("Q",papers(6),10,"A: Is it relevant?",0);
        assertEquals(List.of("Study 0","Study 2","Study 4"),asked,"the odd papers failed the first pass and were never sent");
        assertEquals(6,result.decisions().size());
        assertEquals(List.of("Study 2","Study 4"),result.included().stream().map(Paper::getTitle).toList());
        var first=result.decisions().get(0);
        assertTrue(first.conflict,"yes then no is a disagreement");
        assertEquals(List.of("yes"),first.firstPass);
        assertEquals("A",first.excludedBy);
        assertFalse(result.decisions().get(2).conflict);
        assertTrue(result.decisions().get(1).firstPass.isEmpty(),"a paper the second screener never read has no first-pass copy");
    }
    @Test void aSecondScreenerThatFailsLeavesTheBatchResult()throws Exception{
        Screening.Second down=(q,list,criteria,max)->{throw new java.io.IOException("offline");};
        var result=new Screening(BATCH,down).screen("Q",papers(6),10,"A: Is it relevant?",0);
        assertEquals(3,result.included().size());
        assertTrue(result.decisions().stream().noneMatch(d->d.conflict));
    }
    @Test void survivorsBeyondTheSecondScreenersLimitAreMarkedNotSilentlyKept()throws Exception{
        Screening.Second all=(q,list,criteria,max)->new Screening.Result(list,criteria,list.stream().map(p->decision(p.getTitle(),"yes")).toList());
        int n=Screening.SECOND_LIMIT*2+10;
        var result=new Screening(BATCH,all).screen("Q",papers(n),500,"A: Is it relevant?",0);
        assertEquals(Screening.SECOND_LIMIT,result.included().size());
        assertEquals(n/2-Screening.SECOND_LIMIT,result.decisions().stream().filter(d->Screening.OVER_LIMIT.equals(d.excludedBy)).count());
    }
}

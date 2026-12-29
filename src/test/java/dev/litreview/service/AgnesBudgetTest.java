package dev.litreview.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class AgnesBudgetTest {
    @Test void aChatCallIsPricedWithCachedInputAtTheCachedRate(){
        // 1M prompt tokens of which 900K were cached, and 100K out, on 3.0-pro: 0.1M*0.10 + 0.9M*0.01 + 0.1M*0.30
        assertEquals(0.01+0.009+0.03,AgnesBudget.chat("agnes-3.0-pro",1_000_000,900_000,100_000),1e-9);
        assertEquals(0.0,AgnesBudget.chat("agnes-3.0-pro",0,0,0),1e-12);
    }
    @Test void aCachedCountLargerThanThePromptCannotMakeACallFree(){
        assertEquals(AgnesBudget.chat("agnes-3.0-pro",1000,1000,0),AgnesBudget.chat("agnes-3.0-pro",1000,5000,0),1e-12);
    }
    @Test void aModelWeDoNotKnowIsPricedLikeTheDearest(){
        assertEquals(AgnesBudget.chat("agnes-2.5-pro",1000,0,1000),AgnesBudget.chat("agnes-made-up",1000,0,1000),1e-12);
    }
    @Test void mediaIsPricedBySizeAndBySecond(){
        assertEquals(0.018,AgnesBudget.image("2K"),1e-12);
        assertEquals(0.024,AgnesBudget.image("4K"),1e-12);
        assertEquals(0.025*8,AgnesBudget.video("agnes-video-2.5-flash",8,"720P"),1e-12);
        assertEquals(0.040*12,AgnesBudget.video("agnes-video-2.5",12,"1080P"),1e-12);
    }
}

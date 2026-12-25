package dev.litreview.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DoiServiceTest {
    @Test void normalisesEveryResolverPrefixToTheSameKey(){
        for(String f:new String[]{"10.1234/abc","https://doi.org/10.1234/abc","http://doi.org/10.1234/abc","https://dx.doi.org/10.1234/abc","doi:10.1234/abc","DOI:10.1234/ABC","  10.1234/abc  "})
            assertEquals("10.1234/abc",DoiService.normalise(f),f);
    }
    @Test void returnsEmptyForNullBlankAndWhitespace(){assertEquals("",DoiService.normalise(null));assertEquals("",DoiService.normalise("  "));}
    @Test void leavesABareDoiAlone(){assertEquals("10.1234/abc",DoiService.stripResolver("10.1234/abc"));}
    @Test void keepsPublisherCasingWhenOnlyStripping(){assertEquals("10.1234/ABC",DoiService.stripResolver("https://doi.org/10.1234/ABC"));}
    @Test void doesNotStripAPrefixFromTheMiddle(){assertEquals("10.1234/doi:abc",DoiService.normalise("10.1234/doi:abc"));}
    @Test void treatsTheDotInDoiOrgLiterally(){assertEquals("https://doixorg/10.1/a",DoiService.normalise("https://doiXorg/10.1/a"));}
    @Test void foldsCaseForComparison(){assertEquals(DoiService.normalise("10.1234/ABC"),DoiService.normalise("10.1234/abc"));}
    @Test void acceptsOnlyDoiShapedText(){
        for(String good:new String[]{"10.1234/abc","https://doi.org/10.1038/s41586-021-03819-2","doi:10.1234/a","10.123456789/x"})
            assertTrue(DoiService.isDoi(good),good);
        // Text that is not a DOI used to be stored as a "Citation metadata unavailable" paper, one per word.
        // A registrant prefix is 4 to 9 digits, the same shape /api/library/import has always required.
        for(String bad:new String[]{"not a doi","hello","10.1234","10.1234/","abc/def","","   ",null,"11.1234/abc","10.123/x"})
            assertFalse(DoiService.isDoi(bad),String.valueOf(bad));
    }
}

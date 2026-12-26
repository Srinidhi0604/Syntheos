package dev.litreview.web;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.junit.jupiter.api.Assertions.*;

/** Origin and Host both come from the requesting page, so agreeing is not enough: a write must also be addressed to a name this server answers to. */
class SecurityHeadersTest {
    private static MockHttpServletResponse send(SecurityHeaders filter,String method,String host,String origin)throws Exception{
        var req=new MockHttpServletRequest(method,"/api/notes/blank");
        if(host!=null)req.addHeader("Host",host);
        if(origin!=null)req.addHeader("Origin",origin);
        var res=new MockHttpServletResponse();
        filter.doFilter(req,res,new MockFilterChain());
        return res;
    }
    private static final SecurityHeaders PLAIN=new SecurityHeaders(null,null);

    @Test void aWriteFromAnotherNameThatAgreesWithItsOwnOriginIsRefusedAndNamed()throws Exception{
        var res=send(PLAIN,"POST","evil.test:8080","http://evil.test:8080");
        assertEquals(403,res.getStatus());
        String body=res.getContentAsString();
        assertTrue(body.contains("evil.test:8080"),"the next person debugging a new environment must see which host was refused: "+body);
        assertTrue(body.contains("SYNTHEOS_ALLOWED_HOSTS"));
        assertEquals("application/json",res.getContentType());
    }
    @Test void aWriteToTheNamesThisServerAnswersToGoesThroughOnAnyPort()throws Exception{
        for(String host:new String[]{"localhost:8080","127.0.0.1:18086","[::1]:8080","LOCALHOST:8081","core:8081"})
            assertEquals(200,send(PLAIN,"POST",host,"http://"+host).getStatus(),host);
    }
    @Test void aWriteWhoseOriginDisagreesWithItsHostIsStillRefused()throws Exception{
        assertEquals(403,send(PLAIN,"POST","localhost:8080","http://evil.test:8080").getStatus());
        assertEquals(403,send(PLAIN,"POST","localhost:8080","not a url").getStatus());
        assertEquals(403,send(PLAIN,"POST",null,"http://localhost:8080").getStatus());
    }
    @Test void aRequestWithNoOriginAndAReadAreLeftAlone()throws Exception{
        assertEquals(200,send(PLAIN,"POST","evil.test:8080",null).getStatus(),"curl, a tool and the gateway's own proxying send no Origin");
        for(String method:new String[]{"GET","HEAD","OPTIONS"})assertEquals(200,send(PLAIN,method,"evil.test:8080","http://evil.test:8080").getStatus(),method);
    }
    @Test void aDeploymentCanAddItsOwnNames()throws Exception{
        var filter=new SecurityHeaders(null," lab.example.org , Review.Example.org:8443 ,");
        assertEquals(200,send(filter,"PUT","lab.example.org","http://lab.example.org").getStatus());
        assertEquals(200,send(filter,"PUT","review.example.org:9000","http://review.example.org:9000").getStatus(),"a port is not part of the name");
        assertEquals(403,send(filter,"PUT","evil.test","http://evil.test").getStatus());
        assertEquals(403,send(PLAIN,"PUT","lab.example.org","http://lab.example.org").getStatus(),"without the setting it is a foreign name");
    }
}

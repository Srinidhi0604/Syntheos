package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import jakarta.servlet.http.HttpSession;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static dev.litreview.web.ScientificReviewController.*;

class ScientificReviewControllerTest {
    @TempDir Path dir;
    private HttpSession session(){
        Map<Object,Object> values=new HashMap<>();
        return (HttpSession)java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
            new Class<?>[]{HttpSession.class},(proxy,method,args)->switch(method.getName()){
                case "getAttribute" -> values.get(args[0]);
                case "setAttribute" -> values.put(args[0],args[1]);
                case "removeAttribute" -> values.remove(args[0]);
                default -> throw new UnsupportedOperationException();
            });
    }
    @Test void requiresAssignedAccountAndExactRevision()throws Exception{
        ObjectMapper mapper=new ObjectMapper();
        var projects=new ProteinProjectController(mapper,dir);
        var room=new ScientificReviewController(projects,mapper,dir.resolve("room"));
        UUID id=UUID.randomUUID();
        var p=projects.save(id,new ProteinProjectController.Project(id,0,"","Study","P02754","af","","",List.of(),List.of()));
        var a=session();var b=session();
        var req=new Action(1,"Request","reader","Check the passage",null);
        assertThrows(ResponseStatusException.class,()->room.post(id,req,a));
        var credentials=new Credentials("reader",UUID.randomUUID().toString());
        room.account("register",new Credentials("writer",UUID.randomUUID().toString()),a);
        room.account("register",credentials,b);
        assertThrows(ResponseStatusException.class,()->room.post(id,req,b));
        var event=room.post(id,req,a).events().get(0);
        var decision=new Action(1,"Changes requested",null,"Unclear source",event.id());
        assertEquals(403,assertThrows(ResponseStatusException.class,()->room.post(id,decision,a)).getStatusCode().value());
        room.account("logout",credentials,b);
        assertThrows(ResponseStatusException.class,()->room.post(id,decision,b));
        room.account("login",credentials,b);
        room.post(id,decision,b);
        assertThrows(ResponseStatusException.class,()->room.post(id,decision,b));
        projects.save(id,p);
        assertThrows(ResponseStatusException.class,()->room.post(id,req,a));
        assertEquals(2,new ScientificReviewController(projects,mapper,dir.resolve("room")).room(id,a).events().size());
        assertEquals(1,projects.overview("P02754").size());
    }
}
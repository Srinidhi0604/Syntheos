package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.nio.file.*;
import java.security.*;
import java.time.Instant;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Review permissions apply to decisions, independently of the shared lab notebook. */
@RestController
@RequestMapping("/api/scientific-review")
public class ScientificReviewController {
    private final ProteinProjectController projects;
    private final ObjectMapper mapper;
    private final Path root;
    private static final String USER="scientificReviewer";
    @org.springframework.beans.factory.annotation.Autowired
    public ScientificReviewController(ProteinProjectController projects,ObjectMapper mapper){
        this(projects,mapper,Path.of("data","protein-projects","review-room"));
    }
    ScientificReviewController(ProteinProjectController projects,ObjectMapper mapper,Path root){
        this.projects=projects;this.mapper=mapper;this.root=root;
    }

    public record Credentials(String name,String password){}
    record Account(byte[] salt,byte[] hash){}
    public record Action(int revision,String type,String reviewer,String text,UUID request){}
    public record Event(UUID id,int revision,String type,String author,String reviewer,String text,UUID request,String time){}
    public record Room(String user,List<String> users,List<Event> events){}
    private static void require(boolean ok,HttpStatus status){
        if(!ok)throw new ResponseStatusException(status);
    }
    private static String user(HttpSession session){return Objects.toString(session.getAttribute(USER),"");}
    private Path accounts(){return root.resolve("accounts");}
    private static boolean valid(String name){return name!=null&&name.matches("[a-z][a-z0-9_-]{2,31}");}
    private static byte[] derive(String password,byte[] salt)throws GeneralSecurityException{
        var spec=new PBEKeySpec(password.toCharArray(),salt,600000,256);
        try{return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();}
        finally{spec.clearPassword();}
    }
    private void write(Path path,Object value)throws IOException{
        Files.createDirectories(path.getParent());
        Path temp=Files.createTempFile(path.getParent(),"pending-",".tmp");
        try{
            mapper.writeValue(temp.toFile(),value);
            Files.move(temp,path,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }finally{Files.deleteIfExists(temp);}
    }

    @PostMapping(value="/account/{mode}",consumes="application/json")
    public synchronized void account(@PathVariable String mode,@RequestBody Credentials input,HttpSession session)
            throws IOException,GeneralSecurityException{
        if("logout".equals(mode)){session.removeAttribute(USER);return;}
        require(valid(input.name)&&input.password!=null&&input.password.length()>=12&&input.password.length()<=200,HttpStatus.BAD_REQUEST);
        Path file=accounts().resolve("user-"+input.name+".json");
        if("register".equals(mode)){
            require(!Files.exists(file),HttpStatus.CONFLICT);
            byte[] salt=new byte[16];new SecureRandom().nextBytes(salt);
            write(file,new Account(salt,derive(input.password,salt)));
        }else{
            require("login".equals(mode)&&Files.isRegularFile(file),HttpStatus.UNAUTHORIZED);
            var acc=mapper.readValue(file.toFile(),Account.class);
            require(MessageDigest.isEqual(acc.hash,derive(input.password,acc.salt)),HttpStatus.UNAUTHORIZED);
        }
        session.setAttribute(USER,input.name);
    }

    private Path path(UUID id){return root.resolve("events").resolve(id+".json");}
    private List<Event> events(UUID id)throws IOException{
        return Files.exists(path(id))?new ArrayList<>(Arrays.asList(mapper.readValue(path(id).toFile(),Event[].class))):new ArrayList<>();
    }
    @GetMapping("/{id}")
    public synchronized Room room(@PathVariable UUID id,HttpSession session)throws IOException{
        projects.read(id);
        List<String> users=new ArrayList<>();
        if(!user(session).isEmpty()&&Files.isDirectory(accounts())){
            try(var files=Files.newDirectoryStream(accounts(),"user-*.json")){
                for(Path file:files){
                    String name=file.getFileName().toString();
                    users.add(name.substring(5,name.length()-5));
                }
            }
        }
        Collections.sort(users);
        return new Room(user(session),users,events(id));
    }

    @PostMapping(value="/{id}",consumes="application/json")
    public synchronized Room post(@PathVariable UUID id,@RequestBody Action action,HttpSession session)throws IOException{
        String author=user(session);
        require(!author.isEmpty(),HttpStatus.UNAUTHORIZED);
        require(action.type!=null&&action.text!=null&&!action.text.isBlank()&&action.text.length()<=3000,HttpStatus.BAD_REQUEST);
        synchronized(projects){
            require(projects.read(id).revision()==action.revision,HttpStatus.CONFLICT);
            List<Event> history=events(id);
            String reviewer=null;
            UUID request=null;
            switch(action.type){
                case "Request" -> {
                    reviewer=action.reviewer;
                    require(valid(reviewer)&&!author.equals(reviewer)&&Files.isRegularFile(accounts().resolve("user-"+reviewer+".json")),HttpStatus.BAD_REQUEST);
                }
                case "Comment" -> {}
                case "Accept","Changes requested","Inconclusive" -> {
                    Event parent=history.stream().filter(e->e.id.equals(action.request)&&"Request".equals(e.type)&&e.revision==action.revision)
                        .findFirst().orElseThrow(()->new ResponseStatusException(HttpStatus.BAD_REQUEST));
                    require(author.equals(parent.reviewer)&&!author.equals(parent.author),HttpStatus.FORBIDDEN);
                    require(history.stream().noneMatch(e->parent.id.equals(e.request)),HttpStatus.CONFLICT);
                    request=parent.id;
                }
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            }
            history.add(new Event(UUID.randomUUID(),action.revision,action.type,author,reviewer,action.text.strip(),request,Instant.now().toString()));
            write(path(id),history);
        }
        return room(id,session);
    }
}
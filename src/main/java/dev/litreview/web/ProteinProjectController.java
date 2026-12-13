package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/protein-projects")
public class ProteinProjectController {
    private final Path root;
    private final ObjectMapper mapper;
    @org.springframework.beans.factory.annotation.Autowired
    public ProteinProjectController(ObjectMapper mapper){this(mapper,Path.of("data","protein-projects"));}
    ProteinProjectController(ObjectMapper mapper,Path root){this.mapper=mapper;this.root=root;}

    public record Entry(UUID id,int stage,List<String> fields,String source,String note,
                        String report,String filename,String digest,String recorded,List<UUID> links){
        public Entry{links=links==null?List.of():links;}
    }
    public record Project(UUID id,int revision,String updated,String title,String protein,String source,
                          String report,String question,List<Entry> entries){}
    public record Summary(UUID id,String title,String updated){}

    @GetMapping
    public synchronized List<Summary> list() throws IOException {
        Files.createDirectories(root);
        List<Summary> out=new ArrayList<>();
        try(var files=Files.newDirectoryStream(root,"*.json")){
            for(Path path:files){
                Project p=mapper.readValue(path.toFile(),Project.class);
                out.add(new Summary(p.id,p.title,p.updated));
            }
        }
        out.sort(Comparator.comparing(Summary::updated).reversed());
        return out;
    }
    @GetMapping("/{id}")
    public synchronized Project read(@PathVariable UUID id) throws IOException {
        Path path=root.resolve(id+".json");
        if(!Files.exists(path))throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return mapper.readValue(path.toFile(),Project.class);
    }
    @GetMapping("/{id}/revisions")
    public synchronized List<Integer> revisions(@PathVariable UUID id) throws IOException{
        read(id);
        Path folder=root.resolve(id.toString());
        if(!Files.isDirectory(folder))return List.of();
        try(var files=Files.list(folder)){
            return files.map(path->path.getFileName().toString()).filter(n->n.matches("[0-9]+[.]json"))
                    .map(n->Integer.valueOf(n.substring(0,n.indexOf('.')))).sorted(Comparator.reverseOrder()).toList();
        }
    }
    @GetMapping("/{id}/revisions/{revision}")
    public synchronized Project revision(@PathVariable UUID id,@PathVariable int revision) throws IOException{
        Path path=root.resolve(id.toString()).resolve(revision+".json");
        if(!Files.isRegularFile(path))throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return mapper.readValue(path.toFile(),Project.class);
    }
    @PutMapping("/{id}")
    public synchronized Project save(@PathVariable UUID id,@RequestBody Project p) throws IOException {
        if(!id.equals(p.id)||p.title==null||p.title.isBlank()||p.title.length()>160||p.entries==null
                ||p.entries.size()>2000||mapper.writeValueAsBytes(p).length>4000000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Set<UUID> ids=new HashSet<>();
        Set<String> unique=new HashSet<>();
        Set<UUID> materials=new HashSet<>();
        for(Entry e:p.entries){
            if(e==null||e.id==null||!ids.add(e.id)||e.stage<0||e.stage>4||e.fields==null||
               e.fields.size()!=3||e.fields.stream().anyMatch(Objects::isNull)||e.fields.get(0).isBlank())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            if(e.stage==2||e.stage==3)materials.add(e.id);
            if(e.stage!=2&&e.stage!=3&&!unique.add(e.stage+"-"+e.fields.get(0).strip().toLowerCase(Locale.ROOT)))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            String value=e.fields.get(2);
            try{
                if(!value.isBlank()&&e.stage==1){
                    double purity=Double.parseDouble(value);
                    if(!Double.isFinite(purity)||purity<0||purity>100)throw new NumberFormatException();
                }
                if(!value.isBlank()&&e.stage==3)java.time.LocalDate.parse(value);
            }catch(IllegalArgumentException|java.time.format.DateTimeParseException invalid){
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            }
        }
        for(Entry e:p.entries)if(!e.links.isEmpty()&&(e.stage!=4||!materials.containsAll(e.links)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Files.createDirectories(root);
        Path path=root.resolve(id+".json");
        int current=Files.exists(path)?read(id).revision:0;
        if(current!=p.revision)throw new ResponseStatusException(HttpStatus.CONFLICT);
        Project next=new Project(id,current+1,Instant.now().toString(),p.title.strip(),p.protein,
            p.source,p.report,p.question,p.entries);
        Path tmp=Files.createTempFile(root,"project-",".tmp");
        try{
            mapper.writeValue(tmp.toFile(),next);
            if(current>0){
                Path folder=Files.createDirectories(root.resolve(id.toString()));
                Path prior=folder.resolve(current+".json");
                if(!Files.exists(prior))Files.copy(path,prior);
            }
            Files.move(tmp,path,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }finally{Files.deleteIfExists(tmp);}
        return next;
    }
}

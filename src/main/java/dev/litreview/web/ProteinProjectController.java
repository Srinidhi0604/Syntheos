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
    private final dev.litreview.service.JsonStore store;
    @org.springframework.beans.factory.annotation.Autowired
    public ProteinProjectController(ObjectMapper mapper){this(mapper,Path.of("data","protein-projects"));}
    ProteinProjectController(ObjectMapper mapper,Path root){this.mapper=mapper;this.root=root;this.store=new dev.litreview.service.JsonStore(mapper,false);}

    public record Entry(UUID id,int stage,List<String> fields,String source,String note,
                        String report,String filename,String digest,String recorded,List<UUID> links){
        public Entry{links=links==null?List.of():links;}
    }
    public record Structure(String source,String kind,String model,String internalId,String accession,
                            String modelIdentifier,String modelVersion,String provider,String name,
                            String chain,String residue,String letter,String selectedAt){}
    public record Project(UUID id,int revision,String updated,String title,String protein,String source,
                          String report,String question,List<Entry> entries,List<Review> reviews,Map<String,Object> workspaceView,
                          Structure structure){
        public Project(UUID id,int revision,String updated,String title,String protein,String source,
                       String report,String question,List<Entry> entries,List<Review> reviews){
            this(id,revision,updated,title,protein,source,report,question,entries,reviews,null,null);
        }
        public Project(UUID id,int revision,String updated,String title,String protein,String source,
                       String report,String question,List<Entry> entries,List<Review> reviews,Map<String,Object> workspaceView){
            this(id,revision,updated,title,protein,source,report,question,entries,reviews,workspaceView,null);
        }
        public Project { if(reviews==null)reviews=List.of(); }
    }
    public record Review(String protein,String source,String model,String chain,String residue,String letter,
                         String kind,String note,String doi,String passage,String confidence,String sketch,String recorded,String end,Integer stage){}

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
    public record Overview(UUID id,String title,int revision,List<Review> annotations){}
    @GetMapping("/overview/{protein}")
    public synchronized List<Overview> overview(@PathVariable String protein)throws IOException{
        List<Overview> result=new ArrayList<>();
        if(!Files.isDirectory(root))return result;
        try(var files=Files.newDirectoryStream(root,"*.json")){
            for(Path path:files){
                var p=mapper.readValue(path.toFile(),Project.class);
                var notes=p.reviews.stream().filter(r->protein.equalsIgnoreCase(r.protein)).toList();
                if(!notes.isEmpty()||protein.equalsIgnoreCase(p.protein))
                    result.add(new Overview(p.id,p.title,p.revision,notes));
            }
        }
        return result;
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
    private static Structure checkedStructure(Structure s){
        if(s==null)return null;
        boolean af="af".equals(s.source),pdb="pdb".equals(s.source);
        if(!af&&!pdb)throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String expectedKind=af?"predicted":"experimental";
        if(s.kind!=null&&!expectedKind.equals(s.kind))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(s.model==null||s.model.isBlank()||s.model.length()>64||!s.model.matches("[A-Za-z0-9_.-]+"))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(s.internalId!=null&&(s.internalId.length()>100||!s.internalId.matches("[A-Za-z0-9_-]+")))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(s.accession!=null&&(s.accession.length()>16||!s.accession.matches("[A-Z0-9-]+")))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if((s.modelIdentifier!=null&&s.modelIdentifier.length()>100)||(s.modelVersion!=null&&s.modelVersion.length()>40)||
           (s.provider!=null&&s.provider.length()>160)||(s.name!=null&&s.name.length()>300)||
           (s.chain!=null&&s.chain.length()>8)||(s.selectedAt!=null&&s.selectedAt.length()>64))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if((s.residue!=null&&!s.residue.matches("-?[0-9]{1,7}[A-Za-z]?"))||(s.letter!=null&&!s.letter.matches("[A-Z]")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return new Structure(s.source,expectedKind,s.model.strip(),s.internalId,s.accession,s.modelIdentifier,s.modelVersion,
            s.provider,s.name,s.chain,s.residue,s.letter,s.selectedAt==null||s.selectedAt.isBlank()?Instant.now().toString():s.selectedAt);
    }

    @PutMapping("/{id}")
    public synchronized Project save(@PathVariable UUID id,@RequestBody Project p) throws IOException {
        if(!id.equals(p.id)||p.title==null||p.title.isBlank()||p.title.length()>160||p.entries==null
                ||p.entries.size()>2000||mapper.writeValueAsBytes(p).length>4000000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Structure incomingStructure=checkedStructure(p.structure);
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
        Project previous=Files.exists(path)?read(id):null;
        int current=previous==null?0:previous.revision;
        if(current!=p.revision)throw new ResponseStatusException(HttpStatus.CONFLICT);
        // Older clients omit reviews. Only accept additions, preserving the server's history.
        List<Review> reviews=new ArrayList<>(previous==null?List.of():previous.reviews);
        if(!p.reviews.isEmpty()){
            if(p.reviews.size()<reviews.size()||!p.reviews.subList(0,reviews.size()).equals(reviews))
                throw new ResponseStatusException(HttpStatus.CONFLICT);
            for(Review r:p.reviews.subList(reviews.size(),p.reviews.size())){
                if(r==null||r.protein==null||!r.protein.matches("[A-Z0-9-]{4,16}")||
                   r.model==null||!("af".equals(r.source)&&r.model.equals(r.protein)
                       ||"pdb".equals(r.source)&&r.model.matches("[0-9][A-Z0-9]{3}"))||
                   (r.stage!=null&&(r.stage<0||r.stage>4))||
                   (r.end!=null&&!r.end.matches("-?[0-9]{1,7}[A-Za-z]?"))||
                   r.chain==null||r.chain.length()>8||r.residue==null||!r.residue.matches("-?[0-9]{1,7}[A-Za-z]?")||
                   r.letter==null||!r.letter.matches("[A-Z]")||r.kind==null||!Set.of("Note","Question","Paper").contains(r.kind)||
                   (r.sketch!=null&&(r.sketch.length()>400000||!r.sketch.startsWith("data:image/png;base64,iVBORw0KGgo")))||
                   r.note==null||r.note.isBlank()||r.note.length()>3000||
                   r.doi==null||(!r.doi.isEmpty()&&!r.doi.matches("10[.][0-9]{4,9}/\\S{1,300}"))||
                   ("Paper".equals(r.kind)&&r.doi.isEmpty()))
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
                reviews.add(new Review(r.protein,r.source,r.model,r.chain,r.residue,r.letter,r.kind,
                    r.note.strip(),r.doi,r.passage,r.confidence,r.sketch,Instant.now().toString(),r.end,r.stage));
            }
        }
        Project next=new Project(id,current+1,Instant.now().toString(),p.title.strip(),p.protein,
            p.source,p.report,p.question,p.entries,reviews,
            p.workspaceView!=null?p.workspaceView:previous==null?null:previous.workspaceView,
            incomingStructure!=null?incomingStructure:previous==null?null:previous.structure);
        if(mapper.writeValueAsBytes(next).length>4000000)throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(current>0){
            Path folder=Files.createDirectories(root.resolve(id.toString()));
            Path prior=folder.resolve(current+".json");
            if(!Files.exists(prior))Files.copy(path,prior);
        }
        store.write(path,next);
        return next;
    }
}

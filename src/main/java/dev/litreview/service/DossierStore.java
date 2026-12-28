package dev.litreview.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

/** Saved dossiers, one JSON file each under data/dossiers. Only the newest {@value #MAX_KEPT} are kept, so the list stays usable. */
@Service
public class DossierStore {
    public static final int MAX_KEPT=200;
    private static final Pattern ID=Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    public record Summary(String id,String created,String hypothesis,long answered,long unavailable){}

    private final Path dir;
    private final JsonStore json=new JsonStore(new ObjectMapper().configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,false),true);

    public DossierStore(){this(Path.of("data","dossiers"));}
    public DossierStore(Path dir){this.dir=dir;}

    /** Nothing from a request reaches a path unchecked: an id is a UUID or it is not an id. */
    private Path file(String id){
        if(id==null||!ID.matcher(id).matches())throw new IllegalArgumentException("Not a dossier id.");
        return dir.resolve(id+".json");
    }

    public synchronized void save(HypothesisDossier.Dossier d)throws IOException{
        json.write(file(d.id()),d);
        var files=new ArrayList<>(json.list(dir,"*.json"));
        if(files.size()<=MAX_KEPT)return;
        files.sort(Comparator.comparingLong((Path p)->p.toFile().lastModified()).reversed());
        for(Path old:files.subList(MAX_KEPT,files.size()))Files.deleteIfExists(old);
    }

    public Optional<HypothesisDossier.Dossier> read(String id)throws IOException{
        Path f=file(id);
        return json.exists(f)?Optional.of(json.read(f,HypothesisDossier.Dossier.class)):Optional.empty();
    }

    public List<Summary> list()throws IOException{
        List<Summary> out=new ArrayList<>();
        for(Path f:json.list(dir,"*.json")){
            try{
                var d=json.read(f,HypothesisDossier.Dossier.class);
                String h=d.context().hypothesis();
                out.add(new Summary(d.id(),d.created(),h==null?"":h.length()>120?h.substring(0,120):h,
                    d.evidence().stream().filter(e->e.status().equals(WorkpadAnalysis.DONE)).count(),
                    d.evidence().stream().filter(e->e.status().equals(WorkpadAnalysis.UNAVAILABLE)).count()));
            }catch(IOException unreadable){/* a damaged file is skipped, not allowed to hide the others */}
        }
        out.sort(Comparator.comparing(Summary::created).reversed());
        return out;
    }
}

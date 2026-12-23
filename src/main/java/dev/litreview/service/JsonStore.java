package dev.litreview.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;

/** The one way this app keeps a record in a file: read it, write it atomically, list a folder. Crash-safety is fixed here once.
 *  A write goes to a temp sibling and is renamed over the target, so a kill mid-write leaves the old file whole. Failures throw: callers decide whether a lost write matters. */
public final class JsonStore {
    private final ObjectMapper mapper;
    private final boolean pretty;
    public JsonStore(ObjectMapper mapper,boolean pretty){this.mapper=mapper;this.pretty=pretty;}

    public boolean exists(Path file){return Files.exists(file);}
    public <T> T read(Path file,Class<T> type)throws IOException{return mapper.readValue(file.toFile(),type);}
    public <T> T read(Path file,TypeReference<T> type)throws IOException{return mapper.readValue(file.toFile(),type);}

    /** Writes value as JSON, atomically. Creates parent folders. */
    public void write(Path file,Object value)throws IOException{
        writeBytes(file,(pretty?mapper.writerWithDefaultPrettyPrinter():mapper.writer()).writeValueAsBytes(value));
    }
    /** Writes raw bytes, atomically. Creates parent folders. */
    public void writeBytes(Path file,byte[] bytes)throws IOException{
        Path abs=file.toAbsolutePath();
        Files.createDirectories(abs.getParent());
        Path temp=abs.resolveSibling(abs.getFileName()+".tmp");
        try{
            Files.write(temp,bytes);
            try{Files.move(temp,abs,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
            catch(AtomicMoveNotSupportedException unsupported){Files.move(temp,abs,StandardCopyOption.REPLACE_EXISTING);}
        }finally{Files.deleteIfExists(temp);}
    }
    /** Files in dir matching glob (empty when dir does not exist). */
    public List<Path> list(Path dir,String glob)throws IOException{
        List<Path> out=new ArrayList<>();
        if(!Files.isDirectory(dir))return out;
        try(var files=Files.newDirectoryStream(dir,glob)){for(Path p:files)out.add(p);}
        return out;
    }
}

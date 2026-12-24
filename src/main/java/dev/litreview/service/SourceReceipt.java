package dev.litreview.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;

/** Scoped to a synchronous stream writer. No credentials, searches or user submissions. */
public final class SourceReceipt implements AutoCloseable {
    private static final ThreadLocal<SourceReceipt> active=new ThreadLocal<>();
    private final List<Entry> entries=new ArrayList<>();
    private int remaining=256000;
    public record Entry(String url,String fetched,boolean cached,String sha256,String response){}
    public SourceReceipt(){active.set(this);}
    public List<Entry> drain(){
        var copy=List.copyOf(entries);
        entries.clear();
        return copy;
    }
    @Override public void close(){active.remove();}
    static void capture(String url,String value,Instant fetched,boolean cached){
        var scope=active.get();
        if(scope==null||value==null||scope.entries.size()>=32)return;
        if(!url.matches("https://rest[.]uniprot[.]org/uniprotkb/[A-Za-z0-9-]+[?]fields=[a-z_,]+&format=json")&&
           !url.matches("https://data[.]rcsb[.]org/rest/v1/core/entry/[A-Z0-9]{4}"))return;
        byte[] bytes=value.getBytes(StandardCharsets.UTF_8);
        String digest;
        try{digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(java.security.NoSuchAlgorithmException e){return;}
        boolean include=bytes.length<=scope.remaining;
        if(include)scope.remaining-=bytes.length;
        scope.entries.add(new Entry(url,fetched.toString(),cached,digest,include?value:null));
    }
}

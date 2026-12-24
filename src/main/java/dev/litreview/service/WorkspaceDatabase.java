package dev.litreview.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import dev.litreview.model.WorkspaceState;
import java.nio.file.*;
import java.sql.*;
import java.util.*;

/** Single workspace owner. A generation check rejects competing writers. */
final class WorkspaceDatabase {
    private final String url;
    private final ObjectMapper json;
    private long generation;
    private Map<String,String> previous=Map.of();

    WorkspaceDatabase(Path path,ObjectMapper json) throws Exception {
        Files.createDirectories(path.toAbsolutePath().getParent());
        this.json=json;
        url="jdbc:sqlite:"+path.toAbsolutePath();
        try(var c=open();var s=c.createStatement()){
            s.execute("CREATE TABLE IF NOT EXISTS workspace_meta(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER,generation INTEGER)");
            s.execute("CREATE TABLE IF NOT EXISTS workspace_records(key TEXT PRIMARY KEY,body TEXT NOT NULL)");
        }
    }
    private Connection open() throws SQLException {return DriverManager.getConnection(url);}

    WorkspaceState load(Path legacy) throws Exception {
        try(var c=open();var s=c.createStatement()){
            c.setAutoCommit(false);
            boolean fresh;
            try(var r=s.executeQuery("SELECT version,generation FROM workspace_meta WHERE id=1")){
                fresh=!r.next();
                if(!fresh){
                    if(r.getInt(1)!=1)throw new SQLException("Unsupported workspace version");
                    generation=r.getLong(2);
                }
            }
            Map<String,String> rows=new HashMap<>();
            try(var r=s.executeQuery("SELECT key,body FROM workspace_records")){
                while(r.next())rows.put(r.getString(1),r.getString(2));
            }
            c.commit();
            if(!fresh){
                var state=decode(rows);
                previous=rows;
                return state;
            }
            if(!rows.isEmpty())throw new SQLException("Missing workspace metadata");
        }
        WorkspaceState state=Files.exists(legacy)?json.readValue(legacy.toFile(),WorkspaceState.class):new WorkspaceState();
        save(state);
        return state;
    }

    private WorkspaceState decode(Map<String,String> rows)throws Exception{
        ObjectNode obj=(ObjectNode)json.readTree(Objects.requireNonNull(rows.get("@manifest")));
        for(var it=obj.fields();it.hasNext();){
            var field=it.next();
            if(field.getValue() instanceof ArrayNode list){
                for(int i=0;i<list.size();i++){
                    String key=list.get(i).textValue();
                    if(key==null||!key.startsWith(field.getKey()+"/"))throw new SQLException("Invalid workspace index");
                    list.set(i,json.readTree(Objects.requireNonNull(rows.get(key))));
                }
            }
        }
        return json.treeToValue(obj,WorkspaceState.class);
    }

    private Map<String,String> encode(WorkspaceState state)throws Exception{
        ObjectNode obj=json.valueToTree(state);
        Map<String,String> rows=new HashMap<>();
        for(var it=obj.fields();it.hasNext();){
            var field=it.next();
            if(field.getValue() instanceof ArrayNode list){
                for(int i=0;i<list.size();i++){
                    var item=list.get(i);
                    String key=field.getKey()+"/"+item.path("id").asText("#"+i);
                    while(rows.containsKey(key))key+="#";
                    rows.put(key,json.writeValueAsString(item));
                    list.set(i,TextNode.valueOf(key));
                }
            }
        }
        rows.put("@manifest",json.writeValueAsString(obj));
        return rows;
    }

    void save(WorkspaceState state)throws Exception{
        var next=encode(state);
        if(next.equals(previous))return;
        if(generation==0&&!encode(decode(next)).equals(next))throw new SQLException("Workspace round trip failed");
        try(var c=open()){
            c.setAutoCommit(false);
            try(var claim=c.prepareStatement(generation==0?
                    "INSERT INTO workspace_meta VALUES(1,1,1)":
                    "UPDATE workspace_meta SET generation=generation+1 WHERE id=1 AND generation=?");
                var put=c.prepareStatement("INSERT OR REPLACE INTO workspace_records VALUES(?,?)");
                var delete=c.prepareStatement("DELETE FROM workspace_records WHERE key=?")){
                if(generation!=0)claim.setLong(1,generation);
                if(claim.executeUpdate()!=1)throw new SQLException("Another writer changed this workspace");
                for(var e:next.entrySet())if(!e.getValue().equals(previous.get(e.getKey()))){
                    put.setString(1,e.getKey());put.setString(2,e.getValue());put.addBatch();
                }
                for(var key:previous.keySet())if(!next.containsKey(key)){
                    delete.setString(1,key);delete.addBatch();
                }
                put.executeBatch();delete.executeBatch();c.commit();
                generation++;previous=next;
            }catch(Exception e){c.rollback();throw e;}
        }
    }
}

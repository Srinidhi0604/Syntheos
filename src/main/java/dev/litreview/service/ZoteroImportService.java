package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Paper;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import java.net.URI;
import java.net.URL;
import java.net.HttpURLConnection;
import java.nio.file.Files;
import java.nio.file.Path;
import java.io.InputStream;
import java.util.*;
import java.util.regex.Pattern;

@Service
public class ZoteroImportService {
    private final RestClient client=HttpClients.bounded();
    private final ObjectMapper mapper=new ObjectMapper();
    private static final Pattern YEAR=Pattern.compile("(?:18|19|20)\\d{2}");

    public List<Paper> fetch(String userId,String apiKey,boolean local) throws Exception {
        if(!local&&(!userId.matches("\\d{1,15}")||apiKey==null||apiKey.isBlank()))throw new IllegalArgumentException("Enter your Zotero numeric user ID and a read-only API key");
        String base=local?"http://127.0.0.1:23119/api/users/0/items/top":"https://api.zotero.org/users/"+userId+"/items/top";
        List<Paper> papers=new ArrayList<>();
        for(int start=0;start<2000;start+=100){
            RestClient.RequestHeadersSpec<?> request=client.get().uri(URI.create(base+"?format=json&limit=100&start="+start)).header("Zotero-API-Version","3");
            if(!local)request=request.header("Zotero-API-Key",apiKey);
            JsonNode items=mapper.readTree(request.retrieve().body(String.class));
            if(!items.isArray())throw new IllegalStateException("Zotero returned an unexpected response");
            for(JsonNode item:items){JsonNode data=item.path("data");String type=data.path("itemType").asText("");if(type.equals("attachment")||type.equals("note")||type.equals("annotation"))continue;String title=data.path("title").asText("").trim();if(title.isBlank())continue;
                StringBuilder authors=new StringBuilder();for(JsonNode creator:data.path("creators")){String name=(creator.path("firstName").asText("")+" "+creator.path("lastName").asText("")).trim();if(name.isBlank())name=creator.path("name").asText("");if(!name.isBlank()){if(authors.length()>0)authors.append(" and ");authors.append(name);}}
                String date=data.path("date").asText("");var match=YEAR.matcher(date);String year=match.find()?match.group():"";String doi=data.path("DOI").asText("").replaceFirst("(?i)^https?://doi.org/","").trim();Paper p=new Paper(title,authors.length()>0?authors.toString():"Unknown authors",year,doi);p.setZoteroKey(item.path("key").asText(""));p.setSourceUrl(data.path("url").asText(""));p.setAbstractText(data.path("abstractNote").asText(""));p.setRetrievalStatus("Imported from Zotero");for(JsonNode tag:data.path("tags")){String value=tag.path("tag").asText("").trim();if(!value.isBlank()&&!p.getTags().contains(value))p.getTags().add(value);}papers.add(p);
            }
            if(items.size()<100)break;
        }
        return papers;
    }

    public byte[] attachedPdf(Paper paper,String userId,String apiKey,boolean local) throws Exception {
        if(paper.getZoteroKey().isBlank())return null;
        String base=local?"http://127.0.0.1:23119/api/users/0":"https://api.zotero.org/users/"+userId;
        String childrenUrl=base+"/items/"+paper.getZoteroKey()+"/children?format=json&limit=100";
        RestClient.RequestHeadersSpec<?> request=client.get().uri(URI.create(childrenUrl)).header("Zotero-API-Version","3");
        if(!local)request=request.header("Zotero-API-Key",apiKey);
        JsonNode children=mapper.readTree(request.retrieve().body(String.class));
        for(JsonNode child:children){JsonNode data=child.path("data");if(!data.path("contentType").asText("").equalsIgnoreCase("application/pdf"))continue;String key=child.path("key").asText("");if(!key.matches("[A-Z0-9]{8}"))continue;
            if(local){String url=client.get().uri(URI.create(base+"/items/"+key+"/file/view/url")).retrieve().body(String.class);if(url==null||!url.startsWith("file:/"))continue;Path path=Path.of(URI.create(url.trim())).toRealPath();if(Files.isRegularFile(path)&&Files.size(path)<=40L*1024*1024){byte[] bytes=Files.readAllBytes(path);if(isPdf(bytes))return bytes;}}
            else {HttpURLConnection connection=(HttpURLConnection)new URL(base+"/items/"+key+"/file").openConnection();connection.setConnectTimeout(8000);connection.setReadTimeout(20000);connection.setRequestProperty("Zotero-API-Key",apiKey);connection.setRequestProperty("Zotero-API-Version","3");try{if(connection.getResponseCode()!=200)continue;try(InputStream in=connection.getInputStream()){byte[] bytes=in.readNBytes(40*1024*1024+1);if(bytes.length<=40*1024*1024&&isPdf(bytes))return bytes;}}finally{connection.disconnect();}}
        }
        return null;
    }
    private boolean isPdf(byte[] bytes){return bytes.length>4&&bytes[0]=='%'&&bytes[1]=='P'&&bytes[2]=='D'&&bytes[3]=='F';}
}

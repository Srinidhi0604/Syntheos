package dev.litreview.service;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import org.springframework.stereotype.Service;
import org.w3c.dom.*;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;

@Service
public class CorpusImportService {
    private static final System.Logger LOG=System.getLogger(CorpusImportService.class.getName());
    private final WorkspaceService workspace;private final DoiService doi;private final DoiContentService content;
    private final ExecutorService workers=Executors.newFixedThreadPool(4);
    private final ExecutorService extractionWorker=Executors.newSingleThreadExecutor();
    private final LlmExtractionService llm=new LlmExtractionService();
    private final PdfExtractionService pdf=new PdfExtractionService(llm);
    public CorpusImportService(WorkspaceService w,DoiService d,DoiContentService c){workspace=w;doi=d;content=c;}
    @jakarta.annotation.PostConstruct public void resume(){workspace.importPapers(workspace.state().library);for(Paper p:workspace.state().library){if(p.getAbstractText().isBlank()&&p.getFullText().isBlank()&&p.getConclusionText().isBlank()){p.setExtractionMode("No readable source text; upload PDF");workspace.importPapers(List.of(p));}if(p.getRetrievalStatus().equals("Queued")||p.getRetrievalStatus().startsWith("Retrieving"))workers.submit(()->retrieve(p));if((p.getExtractionMode().equals("Queued AI extraction")||p.getExtractionMode().equals("Extracting with local AI")||p.getExtractionMode().equals("Some evidence failed validation; re-extract"))&&llm.configured())extract(p.getId());}}
    public record Seed(String title,String year,String doi,String sourceUrl){}
    public List<Seed> spreadsheet(byte[] bytes)throws Exception{
        Map<String,byte[]> entries=new HashMap<>();
        try(var zip=new ZipInputStream(new ByteArrayInputStream(bytes))){ZipEntry e;int total=0;while((e=zip.getNextEntry())!=null){byte[] b=zip.readNBytes(10*1024*1024+1);total+=b.length;if(total>30*1024*1024||b.length>10*1024*1024)throw new IOException("Spreadsheet too large");entries.put(e.getName(),b);}}
        List<String> strings=new ArrayList<>();if(entries.containsKey("xl/sharedStrings.xml")){var nodes=xml(entries.get("xl/sharedStrings.xml")).getElementsByTagName("si");for(int i=0;i<nodes.getLength();i++)strings.add(nodes.item(i).getTextContent());}
        List<Seed> seeds=new ArrayList<>();
        for(var entry:entries.entrySet()){if(!entry.getKey().matches("xl/worksheets/sheet\\d+\\.xml"))continue;var rows=xml(entry.getValue()).getElementsByTagName("row");Map<String,String> headers=new HashMap<>();
            for(int i=0;i<rows.getLength();i++){Map<String,String> values=new HashMap<>();var cells=((Element)rows.item(i)).getElementsByTagName("c");for(int j=0;j<cells.getLength();j++){Element cell=(Element)cells.item(j);String col=cell.getAttribute("r").replaceAll("\\d","");NodeList v=cell.getElementsByTagName("v");String value=v.getLength()>0?v.item(0).getTextContent():cell.getTextContent();if(cell.getAttribute("t").equals("s")){int index;try{index=Integer.parseInt(value.trim());}catch(NumberFormatException e){throw new IOException("This spreadsheet has a cell this reader cannot interpret. Export it from Excel or Google Sheets as .xlsx and try again.");}if(index<0||index>=strings.size())throw new IOException("This spreadsheet is missing its shared-strings part. Export it from Excel or Google Sheets as .xlsx and try again.");value=strings.get(index);}values.put(col,value.trim());}
                if(i==0){values.forEach((k,v)->headers.put(v.toLowerCase(Locale.ROOT),k));continue;}
                String d=DoiService.stripResolver(values.getOrDefault(headers.getOrDefault("doi","E"),""));if(d.isBlank())continue;
                seeds.add(new Seed(values.getOrDefault(headers.getOrDefault("paper title","C"),"Untitled paper"),values.getOrDefault(headers.getOrDefault("publication year","D"),""),d,values.getOrDefault(headers.getOrDefault("full-text / source link","G"),"")));
            }
        }if(seeds.isEmpty())throw new IOException("No DOI rows found. Include DOI and Paper Title columns.");return seeds;
    }
    private Document xml(byte[] bytes)throws Exception{var f=DocumentBuilderFactory.newInstance();f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);f.setFeature("http://xml.org/sax/features/external-general-entities",false);f.setFeature("http://xml.org/sax/features/external-parameter-entities",false);return f.newDocumentBuilder().parse(new ByteArrayInputStream(bytes));}
    public int start(List<Seed> seeds){
        if(seeds.size()>500)throw new IllegalArgumentException("Import at most 500 papers at a time");
        for(Seed seed:seeds){
            Paper p=saved(x->x.getDoi().equalsIgnoreCase(seed.doi()));
            if(p==null){p=new Paper(seed.title(),"Unknown authors",seed.year(),seed.doi());p.setRequestedTitle(seed.title());}
            if(p.getSourceUrl().isBlank())p.setSourceUrl(seed.sourceUrl());
            p.setRetrievalStatus("Queued");workspace.importPapers(List.of(p));Paper queued=p;workers.submit(()->retrieve(queued));
        }
        return seeds.size();
    }
    /** Retrieval writes into a blank paper first, so it can never overwrite saved text, findings or an uploaded PDF. */
    private void retrieve(Paper stored){
        if(!workspace.updatePaper(stored.getId(),x->x.setRetrievalStatus("Retrieving metadata and full text")))return;// deleted while queued: do not bring it back
        Paper p=new Paper(stored.getTitle(),stored.getAuthors(),stored.getYear(),stored.getDoi());
        p.setRequestedTitle(stored.getRequestedTitle());p.setSourceUrl(stored.getSourceUrl());p.setInsights(new ArrayList<>(stored.getInsights()));
        try{var found=doi.fetch(p.getDoi());
            if(found.isEmpty()||!found.get(0).isMetadataVerified()){Paper exact=doi.exactTitle(p.getRequestedTitle().isBlank()?p.getTitle():p.getRequestedTitle());if(exact!=null){p.setRequestedDoi(p.getDoi());p.setDoi(exact.getDoi());p.setCitationWarning("DOI corrected from "+p.getRequestedDoi()+" using an exact title match in Crossref. Confirm this correction.");found=List.of(exact);}}
            if(!found.isEmpty()&&found.get(0).isMetadataVerified()){Paper verified=found.get(0);p.setTitle(verified.getTitle());p.setAuthors(verified.getAuthors());p.setYear(verified.getYear());p.setMetadataVerified(true);p.setOriginalBibtex(verified.getOriginalBibtex());
                if(titleOverlap(p.getRequestedTitle(),p.getTitle())<0.4)p.setCitationWarning("Supplied title differs substantially from the DOI record. Confirm the intended paper before using this evidence.");}
            content.enrich(p);
        }catch(Exception e){p.setRetrievalStatus("Retrieval failed; upload PDF or retry");}
        try{fillMissing(stored.getId(),p);}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"could not save a retrieved paper: "+e);}
    }
    /** Fills in Crossref metadata and open full text for freshly imported papers, by id: nothing may hold a Paper across a network call and write it back whole. */
    public void enrichImported(List<String> ids){
        for(String id:ids)workers.submit(()->workspace.workOnPaper(id,false,p->{
            try{
                List<Paper> found=doi.fetch(p.getDoi());
                if(!found.isEmpty()&&found.get(0).isMetadataVerified()){Paper official=found.get(0);p.setTitle(official.getTitle());p.setAuthors(official.getAuthors());p.setYear(official.getYear());p.setMetadataVerified(true);p.setOriginalBibtex(official.getOriginalBibtex());}
                content.enrich(p);
            }catch(Exception e){p.setRetrievalStatus("Metadata lookup failed; retry by DOI");}
        }));
    }
    private Paper saved(java.util.function.Predicate<Paper> match){return workspace.state().library.stream().filter(match).findFirst().orElse(null);}
    private void fillMissing(String id,Paper found)throws Exception{
        boolean kept=workspace.workOnPaper(id,false,s->{
        if(!s.isMetadataVerified()&&found.isMetadataVerified()){s.setTitle(found.getTitle());s.setAuthors(found.getAuthors());s.setYear(found.getYear());s.setDoi(found.getDoi());s.setOriginalBibtex(found.getOriginalBibtex());s.setRequestedDoi(found.getRequestedDoi());s.setCitationWarning(found.getCitationWarning());s.setMetadataVerified(true);}
        boolean newText=s.getFullText().isBlank()&&!found.getFullText().isBlank();
        if(newText){s.setFullText(found.getFullText());s.setSourceFile(found.getSourceFile());}
        if(s.getAbstractText().isBlank())s.setAbstractText(found.getAbstractText());
        if(s.getConclusionText().isBlank()&&!found.getConclusionText().isBlank()){s.setConclusionText(found.getConclusionText());s.setConclusionLabel(found.getConclusionLabel());}
        if(s.getInsights().isEmpty()){s.setInsights(found.getInsights());s.setExtractionMode(found.getExtractionMode());}
        if(s.getSourceUrl().isBlank())s.setSourceUrl(found.getSourceUrl());
        keepPdf(found.getId(),id,newText);
        String status=!s.getConclusionText().isBlank()?"Full text and conclusion available":found.getRetrievalStatus().startsWith("Retrieval failed")?found.getRetrievalStatus():!s.getAbstractText().isBlank()?"Abstract available; upload PDF for conclusion":"Metadata only; upload source PDF";
        s.setRetrievalStatus(s.isMetadataVerified()?status:"DOI metadata could not be verified; "+status);
        });
        if(!kept)keepPdf(found.getId(),id,false);// removed while retrieving
    }
    /** A downloaded PDF follows the saved paper only when its text was used and no PDF is stored yet. */
    private void keepPdf(String from,String to,boolean used){
        var source=java.nio.file.Path.of("data","pdfs",from+".pdf");var target=java.nio.file.Path.of("data","pdfs",to+".pdf");
        try{if(!java.nio.file.Files.exists(source))return;if(used&&!java.nio.file.Files.exists(target))java.nio.file.Files.move(source,target);else java.nio.file.Files.delete(source);}catch(IOException e){LOG.log(System.Logger.Level.WARNING,"could not move or remove a downloaded PDF: "+e);}
    }
    private double titleOverlap(String a,String b){Set<String>x=new HashSet<>(Arrays.asList(a.toLowerCase(Locale.ROOT).split("\\W+"))),y=new HashSet<>(Arrays.asList(b.toLowerCase(Locale.ROOT).split("\\W+")));Set<String>stop=Set.of("a","an","and","the","for","of","in","with","to","using");x.removeAll(stop);y.removeAll(stop);int size=Math.min(x.size(),y.size());x.retainAll(y);return size==0?1:(double)x.size()/size;}
    public void publishers(){
        for(Paper snap:workspace.state().library){
            if(!snap.isMetadataVerified()||!snap.getConclusionText().isBlank()||snap.getSourceUrl().isBlank())continue;
            String id=snap.getId();
            workers.submit(()->{
                if(!workspace.updatePaper(id,x->x.setRetrievalStatus("Retrieving publisher full text")))return;
                Paper work=workspace.paper(id).orElse(null);if(work==null)return;
                try{content.publisherFullText(work);}catch(Exception ignored){}
                // Apply only what the slow fetch computed, to the live record: a stale snapshot must never overwrite newer data or revive a deleted paper.
                workspace.updatePaper(id,x->{
                    if(x.getConclusionText().isBlank()&&!work.getConclusionText().isBlank()){x.setConclusionText(work.getConclusionText());x.setSourceFile(work.getSourceFile());x.setFullText(work.getFullText());if(!work.getInsights().isEmpty())x.setInsights(work.getInsights());}
                    if(x.getAbstractText().isBlank())x.setAbstractText(work.getAbstractText());
                    x.setRetrievalStatus(x.getConclusionText().isBlank()?(x.getAbstractText().isBlank()?"Metadata only; upload source PDF":"Abstract available; upload PDF for conclusion"):"Full text and conclusion available");
                });
            });
        }
    }
    public void extract(String id){
        if(!llm.configured())throw new IllegalStateException("Configure an AI provider before extraction: store your Gemini key and start with tools/start-gemini.sh (see README).");
        for(Paper snap:workspace.state().library){
            if(id!=null&&!id.equals(snap.getId()))continue;if(snap.getAbstractText().isBlank()&&snap.getFullText().isBlank())continue;
            String paperId=snap.getId();
            workspace.updatePaper(paperId,x->x.setExtractionMode("Queued AI extraction"));
            extractionWorker.submit(()->{
                if(!workspace.updatePaper(paperId,x->x.setExtractionMode("Extracting with AI")))return;
                Paper p=workspace.paper(paperId).orElse(null);if(p==null)return;
                List<Insight> insights=null;String mode;
                try{
                    String raw=p.getFullText();String text=raw.replaceAll("\\s+"," ");
                    insights=llm.extract(p.getDoi(),p.getAbstractText(),pdf.labeled(raw,"results?|findings|evaluation"),text.substring(Math.max(0,text.length()-6000)),passages(text,"limitations? of (?:this|our)|this study has|our (?:study|work|approach|method).{0,80}(?:limited|limitation)|we acknowledge"),passages(text,"future (?:work|research|studies)|further (?:research|work|studies)|we (?:plan|intend) to"),p.getConclusionText());
                    mode=llm.lastMode();
                }catch(Exception e){mode="AI extraction failed; original text retained";}
                List<Insight> found=insights;String finalMode=mode;
                workspace.updatePaper(paperId,x->{if(found!=null)x.setInsights(found);x.setExtractionMode(finalMode);});
            });
        }
    }
    public void reparse(){
        for(Paper snap:workspace.state().library){
            String paperId=snap.getId();var path=java.nio.file.Path.of("data","pdfs",paperId+".pdf");
            if(!java.nio.file.Files.exists(path))continue;
            workers.submit(()->{
                try{workspace.workOnPaper(paperId,false,x->pdf.process(x,java.nio.file.Files.readAllBytes(path),x.getSourceFile()));}
                catch(Exception e){workspace.updatePaper(paperId,x->x.setRetrievalStatus("PDF reparse failed: "+e.getMessage()));}
            });
        }
    }
    public void resolveUnverified(){for(Paper p:workspace.state().library)if(!p.isMetadataVerified())workers.submit(()->retrieve(p));}
    private String passages(String text,String terms){int offset=0;for(String sentence:text.split("(?<=[.!?])\\s+")){int start=text.indexOf(sentence,offset);if(start<0)continue;offset=start+sentence.length();if(sentence.toLowerCase(Locale.ROOT).matches(".*(?:"+terms+").*"))return text.substring(start,Math.min(text.length(),start+1200));}return "";}
    public int retry(){List<Seed> seeds=workspace.state().library.stream().filter(p->p.getConclusionText().isBlank()&&!p.getDoi().isBlank()&&!p.getRetrievalStatus().equals("Queued")&&!p.getRetrievalStatus().startsWith("Retrieving")).map(p->new Seed(p.getTitle(),p.getYear(),p.getDoi(),p.getSourceUrl())).toList();return start(seeds);}
}

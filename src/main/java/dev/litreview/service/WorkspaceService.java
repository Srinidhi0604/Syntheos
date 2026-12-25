package dev.litreview.service;

import com.fasterxml.jackson.databind.*;
import dev.litreview.model.*;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import java.nio.file.*;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;

@Service
public class WorkspaceService {
    private final Path file;
    private final WorkspaceDatabase database;
    private final ObjectMapper mapper=new ObjectMapper();
    private final JsonStore store=new JsonStore(mapper,true);
    private final RestClient client=HttpClients.bounded();
    private WorkspaceState state;
    private final DoiService dois;
    private final DoiContentService content;
    private final LibraryEvents libraryEvents;
    @org.springframework.beans.factory.annotation.Autowired public WorkspaceService(DoiService dois,DoiContentService content,LibraryEvents libraryEvents){this(dois,content,libraryEvents,Path.of("data","workspace.json"));}
    WorkspaceService(DoiService dois,DoiContentService content,LibraryEvents libraryEvents,Path file){this.file=file;this.dois=dois;this.content=content;this.libraryEvents=libraryEvents;try{
        var db=file.resolveSibling(file.getFileName()+".sqlite");
        database=Files.exists(db)||Boolean.parseBoolean(System.getenv("SYNTHEOS_WORKSPACE_DB"))?new WorkspaceDatabase(db,mapper):null;
        state=database!=null?database.load(file):Files.exists(file)?mapper.readValue(file.toFile(),WorkspaceState.class):new WorkspaceState();
    }catch(Exception e){throw new IllegalStateException("Cannot read saved workspace. Preserve workspace.json and its SQLite database before restarting.",e);}}
    public synchronized WorkspaceState state(){return mapper.convertValue(state,WorkspaceState.class);}
    /** Copies of the sessions alone, for readers that want no other part of the workspace: state() copies the whole of it, which the notes page polls every 1.5 s. */
    public synchronized List<WorkspaceState.AgentSession> sessions(){return copies(state.sessions,WorkspaceState.AgentSession.class);}
    /** Copies of the library alone. Changing one does not change the stored paper: use updatePaper or workOnPaper for that. */
    public synchronized List<Paper> library(){return copies(state.library,Paper.class);}
    private <T> List<T> copies(List<T> items,Class<T> type){List<T> out=new ArrayList<>(items.size());for(T item:items)out.add(mapper.convertValue(item,type));return out;}
    /** How long progress writes may wait. A kill -9 can lose this much progress (never a durable mutation: those call save() and are on disk before they return). Keep it small. */
    static final long FLUSH_DELAY_MS=300;
    private boolean dirty,flushScheduled;
    private final java.util.concurrent.ScheduledExecutorService flusher=java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r->{Thread t=new Thread(r,"workspace-flush");t.setDaemon(true);return t;});
    /** Marks the state changed and writes it soon: for high-frequency progress reports only. Everything the user would treat as saved must call save(). */
    private synchronized void saveSoon(){dirty=true;if(!flushScheduled){flushScheduled=true;flusher.schedule(this::flush,FLUSH_DELAY_MS,java.util.concurrent.TimeUnit.MILLISECONDS);}}
    /** Writes pending progress now. Takes the same monitor as every mutator; there is no second lock. */
    synchronized void flush(){flushScheduled=false;if(dirty)save();}
    @jakarta.annotation.PreDestroy synchronized void shutdown(){flush();flusher.shutdown();}
    private synchronized void save(){try{if(database!=null)database.save(state);else store.write(file,state);}catch(Exception e){throw new IllegalStateException("Cannot save workspace",e);}dirty=false;try{libraryEvents.changed();}catch(Exception ignored){/* a page that cannot be told about the change is not worth failing a save */}}
    private final LiteratureSearchService searches=new LiteratureSearchService();
    private List<String> searchMessages=List.of();
    public synchronized List<String> searchMessages(){return searchMessages;}
    public List<Paper> search(String query){return searchDetailed(query).papers();}
    private static final int HISTORY_LIMIT=100;
    /** Remembers a search the user ran: newest first, one entry per query, at most 100. */
    public synchronized void recordSearch(String query,int results){String q=query==null?"":query.trim();if(q.isEmpty())return;var list=state.searchHistory;list.removeIf(e->e.query.equalsIgnoreCase(q));var entry=new WorkspaceState.SearchEntry();entry.query=q;entry.results=results;list.add(0,entry);while(list.size()>HISTORY_LIMIT)list.remove(list.size()-1);save();}
    public synchronized void forgetSearch(String query){if(state.searchHistory.removeIf(e->e.query.equals(query)))save();}
    public synchronized void clearSearchHistory(){if(!state.searchHistory.isEmpty()){state.searchHistory.clear();save();}}
    public LiteratureSearchService.Result searchDetailed(String query){var result=searches.search(query,state().library);synchronized(this){searchMessages=result.messages();state.searches++;save();}return result;}
    /** Fetches outside the lock: a slow Crossref call must never block page loads. */
    public boolean add(String doi) {
        if(doi==null||doi.isBlank())return false;
        String wanted=DoiService.normalise(doi);
        if(wanted.isEmpty()||!DoiService.isDoi(doi))return false;
        if(hasDoi(wanted))return false;
        List<Paper> found=dois.fetch(DoiService.stripResolver(doi));if(found.isEmpty())return false;
        Paper p=found.get(0);content.enrich(p);
        synchronized(this){if(hasDoi(wanted))return false;/* added while we were fetching */state.library.add(p);save();return true;}
    }
    private synchronized boolean hasDoi(String normalised){for(Paper p:state.library)if(DoiService.normalise(p.getDoi()).equals(normalised))return true;return false;}
    public synchronized void remove(String doi){List<Paper> removed=state.library.stream().filter(p->p.getId().equals(doi)||(!doi.isBlank()&&p.getDoi().equalsIgnoreCase(doi))).toList();state.library.removeAll(removed);for(Paper p:removed)if(state.deletedPapers.stream().noneMatch(d->d.getId().equals(p.getId())))state.deletedPapers.add(0,p);save();}
    /** Adds or merges papers into the library. An incoming field wins when it is non-blank; a blank one is filled from the stored paper (see ImportPapersTest). */
    public synchronized void importPapers(List<Paper> papers){
        for(Paper p:papers){
            blankUnverifiedEvidence(p);
            Paper old=findStored(p);
            if(old!=null)mergeFromStored(p,old);
            state.library.removeIf(x->x.getId().equals(p.getId()));
            state.library.add(p);// moves the paper to the end of the library: today's behaviour, pinned by ImportPapersTest
        }
        state.extractions=state.library.stream().filter(p->!p.getInsights().isEmpty()).count();
        save();
    }
    /** Evidence that is not in the paper's own text is blanked, never kept. */
    private void blankUnverifiedEvidence(Paper p){
        for(Insight insight:p.getInsights()){
            if(!insight.getEvidence().isBlank()&&!dev.litreview.research.QuoteCheck.appearsIn(insight.getEvidence(),p)){
                insight.setEvidence("");insight.setValue("Supporting passage failed verification against stored source text.");
                p.setExtractionMode("Some evidence failed validation; re-extract");
            }
        }
    }
    /** The library paper this one is a new copy of: same id, or same Zotero key, or same DOI (the first library paper matching any of the three). */
    private Paper findStored(Paper p){
        return state.library.stream().filter(x->x.getId().equals(p.getId())||(!p.getZoteroKey().isBlank()&&x.getZoteroKey().equals(p.getZoteroKey()))||(!p.getDoi().isBlank()&&x.getDoi().equalsIgnoreCase(p.getDoi()))).findFirst().orElse(null);
    }
    private static void mergeFromStored(Paper p,Paper old){
        p.setId(old.getId());
        for(String tag:old.getTags())if(!p.getTags().contains(tag))p.getTags().add(tag);
        if(p.getZoteroKey().isBlank())p.setZoteroKey(old.getZoteroKey());
        if(p.getAbstractText().isBlank())p.setAbstractText(old.getAbstractText());
        if(p.getFullText().isBlank())p.setFullText(old.getFullText());
        if(p.getConclusionText().isBlank())p.setConclusionText(old.getConclusionText());
        if(p.getSourceFile().isBlank())p.setSourceFile(old.getSourceFile());
        if(p.getSourceUrl().isBlank())p.setSourceUrl(old.getSourceUrl());
        if(p.getInsights().isEmpty())p.setInsights(new ArrayList<>(old.getInsights()));
        if(p.getOriginalBibtex().isBlank())p.setOriginalBibtex(old.getOriginalBibtex());
    }
    public synchronized void restorePaper(String id){state.deletedPapers.stream().filter(p->p.getId().equals(id)).findFirst().ifPresent(p->{state.deletedPapers.remove(p);state.library.add(p);save();});}
    public synchronized WorkspaceState.LibraryCollection createCollection(String name){if(name==null||name.isBlank())throw new IllegalArgumentException("Enter a collection name");var c=new WorkspaceState.LibraryCollection();c.name=name.trim();state.collections.add(c);save();return c;}
    public synchronized void renameCollection(String id,String name){if(name==null||name.isBlank())throw new IllegalArgumentException("Enter a collection name");state.collections.stream().filter(c->c.id.equals(id)).findFirst().ifPresent(c->{c.name=name.trim();save();});}
    public synchronized void deleteCollection(String id){state.collections.removeIf(c->c.id.equals(id));state.libraryComments.removeIf(c->c.collectionId.equals(id));save();}
    public synchronized void assignCollection(String id,List<String> ids,boolean add){state.collections.stream().filter(c->c.id.equals(id)).findFirst().ifPresent(c->{for(String paperId:ids){
        // A collection holds papers that exist: an unknown id was stored and then counted in the sidebar for ever.
        if(add&&state.library.stream().anyMatch(p->p.getId().equals(paperId))&&!c.paperIds.contains(paperId))c.paperIds.add(paperId);
        if(!add)c.paperIds.remove(paperId);}save();});}
    public synchronized WorkspaceState.LibraryCollection sharedCollection(String token){return state.collections.stream().filter(c->!c.shareToken.isBlank()&&c.shareToken.equals(token)).findFirst().orElseThrow(()->new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND,"Invitation not found"));}
    public synchronized WorkspaceState.LibraryCollection shareCollection(String id){var c=state.collections.stream().filter(x->x.id.equals(id)).findFirst().orElseThrow();if(c.shareToken.isBlank())c.shareToken=UUID.randomUUID().toString()+UUID.randomUUID();save();return c;}
    public synchronized void stopSharing(String id){var c=state.collections.stream().filter(x->x.id.equals(id)).findFirst().orElseThrow();c.shareToken="";save();}
    public synchronized List<Paper> sharedPapers(String token){var c=sharedCollection(token);return state.library.stream().filter(p->c.paperIds.contains(p.getId())).toList();}
    public synchronized List<WorkspaceState.LibraryComment> sharedComments(String token){var c=sharedCollection(token);return state.libraryComments.stream().filter(x->x.collectionId.equals(c.id)).toList();}
    public synchronized void sharedComment(String token,String paperId,String author,String text){var c=sharedCollection(token);if(!c.paperIds.contains(paperId)||text==null||text.isBlank())throw new IllegalArgumentException("Select a paper and enter a comment");var comment=new WorkspaceState.LibraryComment();comment.collectionId=c.id;comment.paperId=paperId;comment.author=author==null||author.isBlank()?"Collaborator":author.trim().substring(0,Math.min(60,author.trim().length()));comment.text=text.trim().substring(0,Math.min(2000,text.trim().length()));state.libraryComments.add(comment);save();}
    public synchronized void sharedTag(String token,String paperId,String tag,boolean add){var c=sharedCollection(token);if(!c.paperIds.contains(paperId))throw new IllegalArgumentException("Paper is not in this collection");tagPapers(List.of(paperId),tag,add);}
    public synchronized void setInstitutionResolver(String url){if(url!=null&&!url.isBlank()&&(!url.startsWith("https://")||!url.contains("{doi}")))throw new IllegalArgumentException("Use an HTTPS resolver URL containing {doi}");state.institutionResolver=url==null?"":url.trim();save();}
    public synchronized void recordDuplicateDecision(String firstId,String secondId,boolean duplicate,String reason,String method){state.duplicateDecisions.removeIf(x->x.firstId.equals(firstId)&&x.secondId.equals(secondId)||x.firstId.equals(secondId)&&x.secondId.equals(firstId));var d=new WorkspaceState.DuplicateDecision();d.firstId=firstId;d.secondId=secondId;d.duplicate=duplicate;d.reason=reason;d.method=method;state.duplicateDecisions.add(d);save();}
    public synchronized void tagPapers(List<String> ids,String tag,boolean add){if(tag==null||tag.isBlank())return;for(Paper p:state.library)if(ids.contains(p.getId())){if(add&&!p.getTags().contains(tag.trim()))p.getTags().add(tag.trim());if(!add)p.getTags().remove(tag.trim());}save();}
    public synchronized void deletePapers(List<String> ids){for(String id:ids)remove(id);}
    public synchronized void mergePapers(String keepId,String mergeId){
        Paper keep=state.library.stream().filter(p->p.getId().equals(keepId)).findFirst().orElseThrow();
        Paper other=state.library.stream().filter(p->p.getId().equals(mergeId)).findFirst().orElseThrow();
        if(keep==other)return;
        // The longer text wins.
        if(keep.getAbstractText().length()<other.getAbstractText().length())keep.setAbstractText(other.getAbstractText());
        if(keep.getFullText().length()<other.getFullText().length()){keep.setFullText(other.getFullText());keep.setSourceFile(other.getSourceFile());}
        if(keep.getConclusionText().length()<other.getConclusionText().length())keep.setConclusionText(other.getConclusionText());
        if(keep.getInsights().isEmpty())keep.setInsights(other.getInsights());
        for(String tag:other.getTags())if(!keep.getTags().contains(tag))keep.getTags().add(tag);
        // Everything that pointed at the merged paper now points at the kept one.
        for(var c:state.collections)if(c.paperIds.remove(mergeId)&&!c.paperIds.contains(keepId))c.paperIds.add(keepId);
        for(var comment:state.libraryComments)if(comment.paperId.equals(mergeId))comment.paperId=keepId;
        state.duplicateDecisions.removeIf(d->d.firstId.equals(mergeId)||d.secondId.equals(mergeId));
        state.library.remove(other);save();
    }
    public synchronized void keepBoth(String a,String b){String pair=a.compareTo(b)<0?a+":"+b:b+":"+a;if(!state.ignoredDuplicatePairs.contains(pair))state.ignoredDuplicatePairs.add(pair);save();}
    public synchronized List<List<Paper>> duplicatePairs(){
        List<List<Paper>> out=new ArrayList<>();int n=state.library.size();
        // Tokenise each title once (n times), not once per pairing (n^2 times); decisions are looked up by pair key, not scanned. The pairing itself stays O(n^2).
        List<Set<String>> tokens=new ArrayList<>(n);
        for(Paper p:state.library)tokens.add(new HashSet<>(Arrays.asList(Objects.toString(p.getTitle(),"").toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim().split(" "))));
        Map<String,Boolean> decisions=new HashMap<>();
        for(var d:state.duplicateDecisions)decisions.putIfAbsent(d.firstId.compareTo(d.secondId)<0?d.firstId+":"+d.secondId:d.secondId+":"+d.firstId,d.duplicate);
        for(int i=0;i<n;i++)for(int j=i+1;j<n;j++){
            Paper a=state.library.get(i),b=state.library.get(j);
            String pair=a.getId().compareTo(b.getId())<0?a.getId()+":"+b.getId():b.getId()+":"+a.getId();
            if(state.ignoredDuplicatePairs.contains(pair))continue;
            Boolean decision=decisions.get(pair);if(decision!=null){if(decision)out.add(List.of(a,b));continue;}
            Set<String> sx=tokens.get(i),sy=tokens.get(j);int common=0;for(String t:sx)if(sy.contains(t))common++;
            double similarity=(double)common/Math.max(1,Math.max(sx.size(),sy.size()));
            if((!a.getDoi().isBlank()&&a.getDoi().equalsIgnoreCase(b.getDoi()))||similarity>=0.82)out.add(List.of(a,b));
        }
        return out;
    }
    public synchronized WorkspaceState.ResearchReport report(String question) {
        WorkspaceState.ResearchReport r=new WorkspaceState.ResearchReport();r.question=question;
        StringBuilder b=new StringBuilder("# "+question+"\n\n");
        if(state.library.isEmpty())b.append("Add papers to the library before generating a report.\n");
        for(Paper p:state.library){r.dois.add(p.getDoi());b.append("## ").append(p.getTitle()).append(" (").append(p.getYear()).append(")\n");
            b.append("DOI: ").append(p.getDoi()).append("\n\n");
            if(!p.getAbstractText().isBlank())b.append("**Abstract:** ").append(p.getAbstractText()).append("\n\n");
            if(!p.getConclusionText().isBlank())b.append("**Conclusion:** ").append(p.getConclusionText()).append("\n\n");
            p.getInsights().forEach(i->{if(!i.getValue().isBlank())b.append("**").append(i.getField()).append(":** ").append(i.getValue()).append("\n\n");});
        }
        r.content=b.toString();state.reports.add(0,r);save();return r;
    }
    public synchronized WorkspaceState.ResearchReport reportSelected(String question,List<String> ids){
        WorkspaceState.ResearchReport r=new WorkspaceState.ResearchReport();r.question=question;
        StringBuilder b=new StringBuilder("# "+question+"\n\n");
        for(Paper p:state.library)if(ids.contains(p.getId())){r.dois.add(p.getDoi());appendPaper(b,p);}
        r.content=b.toString();state.reports.add(0,r);save();return r;
    }
    private static void appendPaper(StringBuilder b,Paper p){
        b.append("## ").append(p.getTitle()).append(" (").append(p.getYear()).append(")\nDOI: ").append(p.getDoi()).append("\n\n");
        if(!p.getAbstractText().isBlank())b.append("**Abstract:** ").append(p.getAbstractText()).append("\n\n");
        if(!p.getConclusionText().isBlank())b.append("**Conclusion:** ").append(p.getConclusionText()).append("\n\n");
        for(Insight i:p.getInsights())if(!i.getValue().isBlank())b.append("**").append(i.getField()).append(":** ").append(i.getValue()).append("\n\n");
    }
    public synchronized WorkspaceState.SystematicReview reviewSelected(String title,String question,List<String> ids){var r=review(title,question,"");r.paperIds.addAll(ids);save();return r;}
    public synchronized WorkspaceState.SystematicReview review(String title,String question,String criteria){WorkspaceState.SystematicReview r=new WorkspaceState.SystematicReview();r.title=title;r.question=question;r.criteria=criteria;state.reviews.add(0,r);save();return r;}
    public synchronized void screen(String id,String doi,String decision,String reason){state.reviews.stream().filter(r->r.id.equals(id)).findFirst().ifPresent(r->{r.decisions.put(doi,decision);r.reasons.put(doi,reason);save();});}
    public synchronized WorkspaceState.ResearchRoutine routine(String name,String query,String frequency){WorkspaceState.ResearchRoutine r=new WorkspaceState.ResearchRoutine();r.name=name;r.query=query;r.frequency=frequency;state.routines.add(0,r);save();return r;}
    public synchronized void toggleRoutine(String id){state.routines.stream().filter(r->r.id.equals(id)).findFirst().ifPresent(r->{r.enabled=!r.enabled;save();});}
    /** Saves what a routine's search found and stamps the run, in one step under the lock. RoutineService does the slow search outside it. */
    public synchronized void finishRoutine(String id,List<Paper> results){state.routines.stream().filter(r->r.id.equals(id)).findFirst().ifPresent(r->{int added=0;for(Paper p:results){if(state.library.stream().noneMatch(old->old.getDoi().equalsIgnoreCase(p.getDoi()))){state.library.add(p);added++;}}r.lastRun=LocalDateTime.now().toString();r.lastResult=results.size()+" papers found; "+added+" new papers saved";save();});}
    /** Adds a new research session at the top of the list. */
    public synchronized void addSession(WorkspaceState.AgentSession session){state.sessions.add(0,session);while(state.sessions.size()>WorkspaceState.SESSION_LIMIT)state.sessions.remove(state.sessions.size()-1);save();}
    /** Applies a change to a stored session and saves it in one step. Returns false when the session no longer exists. */
    public synchronized boolean updateSession(String id,java.util.function.Consumer<WorkspaceState.AgentSession> change){for(var s:state.sessions)if(s.id.equals(id)){change.accept(s);saveSoon();return true;}return false;}
    /** Applies a change to the live library copy of a paper, under the lock. Returns false when the paper is no longer in the library: a deleted paper must not come back.
     *  Background workers use this (or updateSession) instead of writing a stale deep copy back through importPapers. */
    public synchronized boolean updatePaper(String id,java.util.function.Consumer<Paper> change){for(Paper p:state.library)if(p.getId().equals(id)){change.accept(p);saveSoon();return true;}return false;}
    /** A detached copy of one library paper, for slow work done outside the lock. */
    public synchronized Optional<Paper> paper(String id){return state.library.stream().filter(p->p.getId().equals(id)).findFirst().map(p->mapper.convertValue(p,Paper.class));}
    /** Slow work on a detached paper: a download, a PDF parse, a model call. */
    public interface PaperWork{void on(Paper copy)throws Exception;}
    /** Fields importPapers never lets a blank result erase; mergeFromStored holds the same list. */
    private static final Set<String> KEPT_WHEN_BLANK=Set.of("zoteroKey","abstractText","fullText","conclusionText","sourceFile","sourceUrl","insights","originalBibtex");
    /** Runs slow work on a copy outside the lock, then saves only the fields it changed. A field someone else changed meanwhile keeps their value, unless overwrite is set (a PDF the user just chose). Returns false when the paper is gone: a deleted paper must not come back. */
    public boolean workOnPaper(String id,boolean overwrite,PaperWork work)throws Exception{
        Paper copy=paper(id).orElse(null);if(copy==null)return false;
        JsonNode before=mapper.valueToTree(copy);work.on(copy);JsonNode after=mapper.valueToTree(copy);
        synchronized(this){
            Paper live=state.library.stream().filter(p->p.getId().equals(id)).findFirst().orElse(null);if(live==null)return false;
            JsonNode now=mapper.valueToTree(live);var changes=mapper.createObjectNode();
            after.fields().forEachRemaining(f->{String k=f.getKey();JsonNode v=f.getValue();
                boolean blank=v.isArray()?v.isEmpty():v.asText().isBlank();
                if(!v.equals(before.get(k))&&(overwrite||before.get(k).equals(now.get(k)))&&!(blank&&KEPT_WHEN_BLANK.contains(k)))changes.set(k,v);});
            mapper.readerForUpdating(live).readValue(changes);
            blankUnverifiedEvidence(live);
            state.extractions=state.library.stream().filter(p->!p.getInsights().isEmpty()).count();
            save();return true;
        }
    }
    /** A copy of one session, if it exists. */
    public synchronized Optional<WorkspaceState.AgentSession> session(String id){return state.sessions.stream().filter(s->s.id.equals(id)).findFirst().map(s->mapper.convertValue(s,WorkspaceState.AgentSession.class));}
    /** Stores findings on a library paper only if it still has none, so newer findings and reviewer edits are never overwritten. */
    public synchronized void setInsightsIfMissing(String paperId,List<Insight> insights,String mode){for(Paper p:state.library)if(p.getId().equals(paperId)&&p.getInsights().isEmpty()){p.setInsights(new ArrayList<>(insights));p.setExtractionMode(mode);state.extractions=state.library.stream().filter(x->!x.getInsights().isEmpty()).count();saveSoon();return;}}
    public synchronized void removeSession(String id){if(state.sessions.removeIf(session->session.id.equals(id)))save();}
    public synchronized void addMember(String name){if(name!=null&&!name.isBlank()&&!state.teamMembers.contains(name.trim())){state.teamMembers.add(name.trim());save();}}
    public synchronized void removeMember(String name){state.teamMembers.remove(name);save();}
}

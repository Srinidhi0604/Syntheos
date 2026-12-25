package dev.litreview.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AlphaFoldServiceTest {
    private static final String API = "https://alphafold.ebi.ac.uk/api/prediction/";
    private static final String FILES = "https://alphafold.ebi.ac.uk/files/";

    @TempDir Path cache;

    @Test
    void resolvesAccessionAndNameWithoutSilentlyChoosingFuzzyMatches(){
        var svc=service(new FakeFetcher(),new FakeSources(),250L,2,0);
        var resolved=svc.resolve(" p10001 ");
        assertEquals("accession",resolved.kind());
        assertNotNull(resolved.resolved());
        assertEquals("P10001",resolved.resolved().accession());
        assertEquals("Synthetic one",resolved.resolved().name());
        var named=svc.resolve("kinase");
        assertEquals("name",named.kind());
        assertNull(named.resolved());
        assertEquals(2,named.matches().size());
        var missing=svc.resolve("P00000");
        assertEquals("no-entry",missing.state());
        assertNull(missing.resolved());
        assertThrows(IllegalArgumentException.class,()->svc.resolve("P10001-2"));
        assertTrue(assertThrows(IllegalArgumentException.class,()->svc.resolve("P10001-2")).getMessage().contains("canonical"));
        assertThrows(IllegalArgumentException.class,()->svc.resolve("<script>"));
        assertThrows(IllegalArgumentException.class,()->svc.resolve("x".repeat(65)));
    }

    @Test
    void discoversNormalizedModelAndCachesListing(){
        var fetcher=standardFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var listing=svc.predictions("p10001",false);
        assertEquals("models",listing.state());
        assertFalse(listing.cached());
        assertEquals(1,listing.models().size());
        var model=listing.models().get(0);
        assertEquals("alphafold-db",model.source());
        assertEquals("P10001",model.uniprotAccession());
        assertEquals("6",model.modelVersion());
        assertEquals("AF-P10001-F1",model.modelIdentifier());
        assertEquals(10,model.sequenceLength());
        assertEquals(1,model.coverage().start());
        assertEquals(10,model.coverage().end());
        assertTrue(model.coordinates().available());
        assertEquals("/api/structures/"+model.id()+"/coordinates",model.coordinates().internalUrl());
        assertEquals(Boolean.TRUE,model.pae().available());
        assertEquals("available",model.pae().availability());
        assertEquals("AlphaFold Protein Structure Database",model.provenance().provider());
        assertTrue(model.provenance().sourceRecordUrl().contains("P10001"));
        assertEquals("Synthetic one",listing.protein().name());

        int calls=fetcher.calls.size();
        var cached=svc.predictions("P10001",false);
        assertTrue(cached.cached());
        assertEquals(calls,fetcher.calls.size());
    }

    @Test
    void unknownAccessionAndEmptyListAreCleanNoPredictionStates(){
        var fetcher=new FakeFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var none=svc.predictions("P10004",false);
        assertEquals("no-prediction",none.state());
        assertTrue(none.models().isEmpty());
        assertTrue(none.message().contains("no predicted structure"));
        fetcher.routes.put(API+"P10005",new AlphaFoldService.Reply(200,"[]","application/json",API+"P10005",null));
        var empty=svc.predictions("P10005",false);
        assertEquals("no-prediction",empty.state());
        assertTrue(empty.models().isEmpty());
    }

    @Test
    void metadataDownloadsOnceComputesBandsAndServesRawCoordinatesFromCache(){
        var fetcher=standardFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var model=svc.predictions("P10001",false).models().get(0);
        var meta=svc.metadata(model.id());
        assertFalse(meta.cached());
        assertEquals(10,meta.residues().size());
        assertTrue(meta.confidence().available());
        assertEquals("pLDDT",meta.confidence().metric());
        // Exact band boundaries: 90 -> very high, 70 -> confident, 50 -> low, below 50 -> very low.
        assertEquals(0.3,meta.confidence().veryHigh(),0.0001); // 95, 91, 90
        assertEquals(0.2,meta.confidence().confident(),0.0001); // 89.9, 70
        assertEquals(0.2,meta.confidence().low(),0.0001); // 69.9, 50
        assertEquals(0.3,meta.confidence().veryLow(),0.0001); // 49.9, 25, 10
        assertEquals(1,meta.residues().get(0).sequenceIndex());
        assertEquals(90.0,meta.residues().get(2).plddt(),0.001);
        assertEquals("pdb-residue-number-to-uniprot-sequence",meta.mapping().method());
        assertEquals(0,meta.mapping().offset());
        assertNotNull(meta.coordinates().sha256());
        assertEquals("chemical/x-pdb",meta.coordinates().contentType());
        assertEquals("M",meta.residues().get(0).aa());

        int pdbCalls=fetcher.calls.stream().filter(u->u.endsWith(".pdb")).toList().size();
        var second=svc.metadata(model.id());
        assertTrue(second.cached());
        assertEquals(pdbCalls,fetcher.calls.stream().filter(u->u.endsWith(".pdb")).toList().size());
        String pdb=svc.coordinates(model.id()).text();
        assertEquals(fixture("P10001-model.pdb"),pdb);
    }

    @Test
    void offsetAndMissingResiduesAreMappedWithoutInventingPositions(){
        var fetcher=standardFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var model=svc.predictions("P10002",false).models().get(0);
        var meta=svc.metadata(model.id());
        assertEquals(10,meta.residues().size());
        assertEquals(100,meta.mapping().offset());
        assertEquals(10,meta.mapping().observed());
        assertEquals(10,meta.mapping().matched());
        assertEquals(List.of(1,2,3,6,7,8,9,10,11,12),meta.residues().stream().map(AlphaFoldService.Residue::sequenceIndex).toList());
        assertEquals("101",meta.residues().get(0).resi());
        assertTrue(meta.residues().stream().noneMatch(r->r.sequenceIndex()==4||r.sequenceIndex()==5));
        assertTrue(meta.mapping().note().contains("Missing residues remain absent"));
        assertEquals("Mus musculus",meta.organism());
    }

    @Test
    void missingPaeIsAnExplicitUnavailableStateNotABrokenChart(){
        var svc=service(standardFetcher(),new FakeSources(),250L,2,0);
        var model=svc.predictions("P10002",false).models().get(0);
        var meta=svc.metadata(model.id());
        assertEquals(Boolean.FALSE,meta.pae().available());
        assertEquals("unavailable",meta.pae().availability());
        assertEquals("PAE not provided for this model.",meta.pae().message());
        var error=assertThrows(AlphaFoldService.NotFound.class,()->svc.pae(model.id()));
        assertEquals("pae-unavailable",error.code());
        assertTrue(error.getMessage().contains("PAE not provided"));
    }

    @Test
    void paeMatrixIsNormalizedIndexedAndCached(){
        var fetcher=standardFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var model=svc.predictions("P10001",false).models().get(0);
        svc.metadata(model.id());
        var pae=svc.pae(model.id());
        assertTrue(pae.available());
        assertEquals("Å",pae.units());
        assertEquals(10,pae.size());
        assertEquals(10,pae.pae().length);
        assertEquals(0.2,pae.pae()[0][0],0.0001);
        assertEquals(14.0,pae.pae()[0][9],0.0001);
        assertEquals(0.2,pae.min(),0.0001);
        assertEquals(14.0,pae.max(),0.0001);
        assertEquals("1",pae.residueNumbers().get(0));
        assertEquals("10",pae.residueNumbers().get(9));
        assertTrue(pae.description().contains("not a measured displacement"));
        assertFalse(pae.cached());
        int paeCalls=fetcher.calls.stream().filter(u->u.endsWith("predicted_aligned_error_v6.json")).toList().size();
        var again=svc.pae(model.id());
        assertTrue(again.cached());
        assertEquals(paeCalls,fetcher.calls.stream().filter(u->u.endsWith("predicted_aligned_error_v6.json")).toList().size());
    }

    @Test
    void invalidPaeAndHtmlCoordinatesAreRejected(){
        var fetcher=standardFetcher();
        fetcher.routes.put(API+"P10006",new AlphaFoldService.Reply(200,
            "[{\"providerId\":\"GDM\",\"entryId\":\"AF-P10006-F1\",\"latestVersion\":1,\"uniprotAccession\":\"P10006\","+
            "\"uniprotSequence\":\"ACDEFGHIKLMN\",\"uniprotStart\":1,\"uniprotEnd\":12,"+
            "\"pdbUrl\":\""+FILES+"AF-P10006-F1-model_v1.pdb\",\"paeDocUrl\":\""+FILES+"P10002-pae.json\"}]",
            "application/json",API+"P10006",null));
        fetcher.routes.put(FILES+"AF-P10006-F1-model_v1.pdb",new AlphaFoldService.Reply(200,fixture("P10002-model.pdb"),"chemical/x-pdb",FILES+"AF-P10006-F1-model_v1.pdb",null));
        fetcher.routes.put(FILES+"P10002-pae.json",new AlphaFoldService.Reply(200,fixture("P10002-pae.json"),"application/json",FILES+"P10002-pae.json",null));
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var model=svc.predictions("P10006",false).models().get(0);
        svc.metadata(model.id());
        var bad=assertThrows(AlphaFoldService.ProviderException.class,()->svc.pae(model.id()));
        assertEquals(502,bad.status());
        assertEquals("provider-invalid",bad.code());

        fetcher.routes.put(API+"P10007",new AlphaFoldService.Reply(200,
            "[{\"providerId\":\"GDM\",\"entryId\":\"AF-P10007-F1\",\"latestVersion\":1,\"uniprotAccession\":\"P10007\","+
            "\"uniprotSequence\":\"MKTAYIAKQR\",\"pdbUrl\":\""+FILES+"AF-P10007-F1-model_v1.pdb\"}]",
            "application/json",API+"P10007",null));
        fetcher.routes.put(FILES+"AF-P10007-F1-model_v1.pdb",new AlphaFoldService.Reply(200,"<!doctype html><title>403</title>","text/html",FILES+"AF-P10007-F1-model_v1.pdb",null));
        var htmlModel=svc.predictions("P10007",false).models().get(0);
        var htmlError=assertThrows(AlphaFoldService.ProviderException.class,()->svc.metadata(htmlModel.id()));
        assertEquals("provider-invalid",htmlError.code());
        assertTrue(htmlError.getMessage().contains("unreadable"));
    }

    @Test
    void noConfidenceDataIsExplicit(){
        var svc=service(standardFetcher(),new FakeSources(),250L,2,0);
        var model=svc.predictions("P10003",false).models().get(0);
        var meta=svc.metadata(model.id());
        assertFalse(meta.confidence().available());
        assertTrue(meta.confidence().note().contains("No confidence data"));
        assertNull(meta.confidence().mean());
    }

    @Test
    void providerRetriesAreBoundedAndNotUsedFor404OrBadPayloads(){
        var replies=new ArrayList<AlphaFoldService.Reply>();
        var sleeps=new ArrayList<Long>();
        var attempts=new AtomicInteger();
        AlphaFoldService.Fetcher fetcher=(url,max,accept)->{
            attempts.incrementAndGet();
            return replies.remove(0);
        };
        var svc=new AlphaFoldService(new FakeSources(),fetcher,cache.resolve("r"),AlphaFoldService.DEFAULT_TTL_MS,2,0,sleeps::add);
        for(int i=0;i<3;i++)replies.add(new AlphaFoldService.Reply(429,"","text/plain",API+"P10001","1"));
        var limited=assertThrows(AlphaFoldService.ProviderException.class,()->svc.predictions("P10001",false));
        assertEquals(503,limited.status());
        assertEquals("provider-rate-limited",limited.code());
        assertEquals(3,attempts.get());
        assertEquals(List.of(1000L,1000L),sleeps);

        attempts.set(0);replies.clear();
        replies.add(new AlphaFoldService.Reply(404,"","text/plain",API+"P10001",null));
        var none=new AlphaFoldService(new FakeSources(),fetcher,cache.resolve("r404"),AlphaFoldService.DEFAULT_TTL_MS,2,0,sleeps::add).predictions("P10001",false);
        assertEquals("no-prediction",none.state());
        assertEquals(1,attempts.get());

        attempts.set(0);replies.clear();
        replies.add(new AlphaFoldService.Reply(503,"","text/plain",API+"P10001",null));
        replies.add(new AlphaFoldService.Reply(200,fixture("P10001-prediction.json"),"application/json",API+"P10001",null));
        var recovered=new AlphaFoldService(new FakeSources(),fetcher,cache.resolve("r500"),AlphaFoldService.DEFAULT_TTL_MS,2,0,sleeps::add).predictions("P10001",false);
        assertEquals("models",recovered.state());
        assertEquals(2,attempts.get());

        attempts.set(0);
        AlphaFoldService.Fetcher blocked=(url,max,accept)->{attempts.incrementAndGet();throw new AlphaFoldService.FetchFailure(false,"too-large","too big");};
        var blockedError=assertThrows(AlphaFoldService.ProviderException.class,
            ()->new AlphaFoldService(new FakeSources(),blocked,cache.resolve("blocked"),AlphaFoldService.DEFAULT_TTL_MS,2,0,sleeps::add).predictions("P10001",false));
        assertEquals(502,blockedError.status());
        assertEquals("provider-too-large",blockedError.code());
        assertEquals(1,attempts.get());

        attempts.set(0);
        AlphaFoldService.Fetcher malformed=(url,max,accept)->{attempts.incrementAndGet();return new AlphaFoldService.Reply(200,"not json","application/json",url,null);};
        var bad=assertThrows(AlphaFoldService.ProviderException.class,
            ()->new AlphaFoldService(new FakeSources(),malformed,cache.resolve("bad"),AlphaFoldService.DEFAULT_TTL_MS,2,0,sleeps::add).predictions("P10001",false));
        assertEquals("provider-invalid",bad.code());
        assertEquals(1,attempts.get());
    }

    @Test
    void cachedDataSurvivesRestartAndRefreshKeepsOldAssets(){
        var fetcher=standardFetcher();
        var svc=service(fetcher,new FakeSources(),250L,2,0);
        var v6=svc.predictions("P10001",false).models().get(0);
        svc.metadata(v6.id());
        assertEquals(10,svc.pae(v6.id()).size());
        String oldCoordinates=svc.coordinates(v6.id()).text();

        var offline=new FakeFetcher();
        offline.handler=url->{throw new IllegalStateException("offline");};
        var restarted=service(offline,new FakeSources(),0L,2,0);
        assertTrue(restarted.metadata(v6.id()).cached());
        assertEquals(oldCoordinates,restarted.coordinates(v6.id()).text());
        assertTrue(restarted.pae(v6.id()).cached());
        var staleList=restarted.predictions("P10001",false);
        assertTrue(staleList.cached());
        assertEquals(v6.id(),staleList.models().get(0).id());
        assertTrue(staleList.message()!=null&&staleList.message().contains("cached"));

        // Refresh returns a newer provider version without overwriting the old structure or blob.
        String v7="[{\"providerId\":\"GDM\",\"entryId\":\"AF-P10001-F1\",\"latestVersion\":7,\"modelCreatedDate\":\"2025-09-01T00:00:00Z\",\"toolUsed\":\"AlphaFold Monomer v2.0 pipeline\",\"uniprotAccession\":\"P10001\",\"uniprotDescription\":\"Synthetic fixture protein one\",\"organismScientificName\":\"Homo sapiens\",\"uniprotSequence\":\"MKTAYIAKQR\",\"sequenceStart\":1,\"sequenceEnd\":10,\"uniprotStart\":1,\"uniprotEnd\":10,\"pdbUrl\":\""+FILES+"AF-P10001-F1-model_v7.pdb\"}]";
        fetcher.routes.put(API+"P10001",new AlphaFoldService.Reply(200,v7,"application/json",API+"P10001",null));
        fetcher.routes.put(FILES+"AF-P10001-F1-model_v7.pdb",new AlphaFoldService.Reply(200,fixture("P10001-model.pdb"),"chemical/x-pdb",FILES+"AF-P10001-F1-model_v7.pdb",null));
        int oldApiCalls=fetcher.calls.size();
        var refreshed=svc.predictions("P10001",true);
        assertEquals("7",refreshed.models().get(0).modelVersion());
        assertFalse(refreshed.models().get(0).id().equals(v6.id()));
        assertTrue(fetcher.calls.size()>oldApiCalls);
        assertTrue(svc.metadata(v6.id()).cached());
        assertEquals(oldCoordinates,svc.coordinates(v6.id()).text());
    }

    @Test
    void concurrentRequestsForOneModelCoalesceToOneDownload() throws Exception {
        var fetcher=standardFetcher();
        var downloads=new AtomicInteger();
        AlphaFoldService.Fetcher slow=(url,max,accept)->{
            if(url.endsWith(".pdb")){downloads.incrementAndGet();try{Thread.sleep(120);}catch(InterruptedException e){Thread.currentThread().interrupt();}}
            return fetcher.fetch(url,max,accept);
        };
        var svc=new AlphaFoldService(new FakeSources(),slow,cache.resolve("concurrent"),AlphaFoldService.DEFAULT_TTL_MS,2,0,ms->{});
        var model=svc.predictions("P10001",false).models().get(0);
        AtomicReference<Throwable> failure=new AtomicReference<>();
        CountDownLatch go=new CountDownLatch(1);
        ExecutorService pool=Executors.newFixedThreadPool(2);
        try{
            Future<?> a=pool.submit(()->{try{go.await();svc.metadata(model.id());}catch(Throwable t){failure.set(t);}});
            Future<?> b=pool.submit(()->{try{go.await();svc.metadata(model.id());}catch(Throwable t){failure.set(t);}});
            go.countDown();
            a.get(5,TimeUnit.SECONDS);b.get(5,TimeUnit.SECONDS);
        }finally{pool.shutdownNow();}
        assertNull(failure.get());
        assertEquals(1,downloads.get());
    }

    @Test
    void cacheStatusCleanupAndProtectedRefsRespectLimit() throws Exception {
        Path dir=cache.resolve("limits");
        var fetcher=standardFetcher();
        var large=new AlphaFoldService(new FakeSources(),fetcher,dir,AlphaFoldService.DEFAULT_TTL_MS,2,250L,ms->{},512L*1024*1024);
        var one=large.predictions("P10001",false).models().get(0);
        var two=large.predictions("P10002",false).models().get(0);
        large.metadata(one.id());large.metadata(two.id());
        Path orphan=dir.resolve("coordinates").resolve("orphan.pdb");Files.writeString(orphan,"orphan");
        var small=new AlphaFoldService(new FakeSources(),fetcher,dir,AlphaFoldService.DEFAULT_TTL_MS,2,250L,ms->{},1L);
        var before=small.cacheStatus();
        assertTrue(before.overLimit()&&before.bytes()>1);
        assertEquals(1,before.maxBytes());
        int deleted=small.cleanupCache(java.util.List.of(one.id(),two.id()));
        assertEquals(1,deleted);
        assertFalse(Files.exists(orphan));
        assertTrue(small.cacheStatus().bytes()>1);
        int evicted=small.cleanupCache(java.util.List.of(one.id()));
        assertTrue(evicted>0,"one="+one.id()+" two="+two.id()+" status="+small.cacheStatus());
        assertTrue(small.cacheStatus().bytes()>0);
        var refetched=small.metadata(two.id());
        assertFalse(refetched.cached());
    }

    private AlphaFoldService service(AlphaFoldService.Fetcher fetcher,ProteinSources sources,long ttl,long retries,long base){
        return new AlphaFoldService(sources,fetcher,cache,ttl,retries,base,ms->{});
    }

    private static FakeFetcher standardFetcher(){
        var f=new FakeFetcher();
        f.routes.put(API+"P10001",new AlphaFoldService.Reply(200,fixture("P10001-prediction.json"),"application/json",API+"P10001",null));
        f.routes.put(FILES+"AF-P10001-F1-model_v6.pdb",new AlphaFoldService.Reply(200,fixture("P10001-model.pdb"),"chemical/x-pdb",FILES+"AF-P10001-F1-model_v6.pdb",null));
        f.routes.put(FILES+"AF-P10001-F1-predicted_aligned_error_v6.json",new AlphaFoldService.Reply(200,fixture("P10001-pae.json"),"application/json",FILES+"AF-P10001-F1-predicted_aligned_error_v6.json",null));
        f.routes.put(API+"P10002",new AlphaFoldService.Reply(200,fixture("P10002-prediction.json"),"application/json",API+"P10002",null));
        f.routes.put(FILES+"AF-P10002-F1-model_v4.pdb",new AlphaFoldService.Reply(200,fixture("P10002-model.pdb"),"chemical/x-pdb",FILES+"AF-P10002-F1-model_v4.pdb",null));
        f.routes.put(API+"P10003",new AlphaFoldService.Reply(200,fixture("P10003-prediction.json"),"application/json",API+"P10003",null));
        f.routes.put(FILES+"AF-P10003-F1-model_v2.pdb",new AlphaFoldService.Reply(200,fixture("P10003-model.pdb"),"chemical/x-pdb",FILES+"AF-P10003-F1-model_v2.pdb",null));
        return f;
    }
    private static String fixture(String name){
        try(var in=AlphaFoldServiceTest.class.getResourceAsStream("/alphafold/"+name)){
            if(in==null)throw new IllegalStateException("missing fixture "+name);
            return new String(in.readAllBytes(),StandardCharsets.UTF_8);
        }catch(IOException e){throw new IllegalStateException(e);}
    }

    static class FakeFetcher implements AlphaFoldService.Fetcher{
        final Map<String,AlphaFoldService.Reply> routes=new ConcurrentHashMap<>();
        final List<String> calls=Collections.synchronizedList(new ArrayList<>());
        Function<String,AlphaFoldService.Reply> handler;
        @Override public AlphaFoldService.Reply fetch(String url,long maxBytes,String accept) throws IOException{
            calls.add(url);
            if(handler!=null)return handler.apply(url);
            var r=routes.get(url);
            if(r!=null)return r;
            return new AlphaFoldService.Reply(404,"","text/plain",url,null);
        }
    }

    static class FakeSources implements ProteinSources{
        final Map<String,Details> entries=new HashMap<>();
        FakeSources(){
            entries.put("P10001",new Details("P10001","Synthetic one","TST1","Homo sapiens",10,"MKTAYIAKQR",List.of(),new Af(65.4,.5,.2,.2,.1)));
            entries.put("P10002",new Details("P10002","Synthetic two","TST2","Mus musculus",12,"ACDEFGHIKLMN",List.of(),null));
            entries.put("P10003",new Details("P10003","Synthetic three","TST3","Homo sapiens",10,"MKTAYIAKQR",List.of(),new Af(10,0,0,0,1)));
        }
        @Override public List<Match> search(String query){
            if(query==null||!query.toLowerCase().contains("kinase"))return List.of();
            return List.of(new Match("P10001","Synthetic kinase one","TST1","Homo sapiens",10,0),
                new Match("P10002","Synthetic kinase two","TST2","Mus musculus",12,0));
        }
        @Override public Optional<Details> details(String accession){return Optional.ofNullable(entries.get(accession));}
        @Override public Optional<PdbInfo> pdb(String id){return Optional.empty();}
        @Override public Optional<String> model(String source,String id){return Optional.empty();}
    }
}

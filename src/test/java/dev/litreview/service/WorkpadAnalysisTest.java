package dev.litreview.service;

import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;

class WorkpadAnalysisTest {
    private static final String SEQ="MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ";
    private WorkpadAnalysis.Step step(List<WorkpadAnalysis.Step> steps,String id){
        return steps.stream().filter(s->s.id().equals(id)).findFirst().orElseThrow(()->new AssertionError("no step "+id+" in "+steps.stream().map(WorkpadAnalysis.Step::id).toList()));
    }

    @Test void readsTheSequenceItWasGiven(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal(SEQ,null,null,null,null,null));
        var s=step(steps,"sequence");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        assertTrue(s.detail().startsWith(SEQ.length()+" residues"),s.detail());
        assertTrue(s.evidence().contains("Q 4 (12.1%)"),s.evidence()); // counted, not guessed
    }
    @Test void rejectsSomethingThatIsNotASequence(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal("beta sheet here!",null,null,null,null,null));
        assertEquals(WorkpadAnalysis.UNAVAILABLE,step(steps,"sequence").status());
        assertEquals(WorkpadAnalysis.UNAVAILABLE,step(steps,"fold").status());
        assertTrue(step(steps,"fold").detail().contains("valid sequence"));
    }
    @Test void reportsTheRealMeanPlddtFromTheFoldService(){
        String pdb="ATOM      1  CA  MET A   1      11.000  11.000  11.000  1.00  0.90           C\nATOM      2  CA  LYS A   2      12.000  12.000  12.000  1.00  0.70           C\n";
        var folds=new FoldService((url,body)->"{\"pdb\":"+new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(pdb)+"}");
        var steps=folds==null?null:new WorkpadAnalysis(folds,null,null).analyze(new WorkpadAnalysis.Proposal(SEQ,null,null,null,null,null));
        var s=step(steps,"fold");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        assertTrue(s.detail().contains("80.0"),s.detail()); // (90+70)/2, rescaled from ESMFold's 0-1
    }
    @Test void saysWhyThereIsNoFoldInsteadOfInventingOne(){
        var folds=new FoldService((url,body)->{throw new IllegalStateException("ESM Atlas timed out");});
        var steps=new WorkpadAnalysis(folds,null,null).analyze(new WorkpadAnalysis.Proposal(SEQ,null,null,null,null,null));
        var s=step(steps,"fold");
        assertEquals(WorkpadAnalysis.UNAVAILABLE,s.status());
        assertTrue(s.detail().startsWith("No prediction, and no confidence to report:"),s.detail());
        assertFalse(s.detail().matches(".*\\d+\\.\\d+.*"),"no confidence may be invented: "+s.detail());
        assertTrue(s.evidence().contains("ESMFold2")&&s.evidence().contains("BIOHUB_API_KEY"),s.evidence());
        assertEquals("https://docs.biohub.ai/api/protein/models/fold",s.links().get(0).href());
    }
    @Test void echoesTheDrawnTopologyAsTheResearchersOwn(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal(null,"beta-alpha-beta",
            Map.of("helix",2,"strand",4,"loop",0),null,null,null));
        var s=step(steps,"topology");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        assertTrue(s.detail().contains("Read from your sketch"),s.detail());
        assertTrue(s.detail().contains("beta-alpha-beta")&&s.detail().contains("2 helix")&&s.detail().contains("4 strand"),s.detail());
        assertFalse(s.detail().contains("0 loop"),s.detail());
        assertTrue(s.evidence().contains("no secondary-structure assignment"),s.evidence());
    }
    @Test void usesRealEntryDataForAnAccession(){
        var sources=new ProteinSources(){
            public List<Match> search(String q){return List.of();}
            public Optional<Details> details(String a){return Optional.of(new Details(a,"Lysozyme","LYZ","Homo sapiens",148,SEQ,List.of("1LYZ"),new Af(92.5,80,15,3,2)));}
            public Optional<PdbInfo> pdb(String id){return Optional.empty();}
            public Optional<String> model(String s,String i){return Optional.empty();}
        };
        var steps=new WorkpadAnalysis(null,sources,null).analyze(new WorkpadAnalysis.Proposal(null,null,null,List.of("P0CG48"),null,null));
        var s=step(steps,"knownStructure:P0CG48");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        assertTrue(s.detail().contains("Lysozyme")&&s.detail().contains("148 residues"),s.detail());
        assertTrue(s.evidence().contains("92.5")&&s.evidence().contains("1LYZ"),s.evidence());
    }
    @Test void surfacesAnUnreachableSourceAsUnavailable(){
        var sources=new ProteinSources(){
            public List<Match> search(String q){return List.of();}
            public Optional<Details> details(String a){throw new ProteinSources.Unavailable(new java.io.IOException("connect timed out"));}
            public Optional<PdbInfo> pdb(String id){return Optional.empty();}
            public Optional<String> model(String s,String i){return Optional.empty();}
        };
        var steps=new WorkpadAnalysis(null,sources,null).analyze(new WorkpadAnalysis.Proposal(null,null,null,List.of("P0CG48","nonsense"),null,null));
        assertEquals(WorkpadAnalysis.UNAVAILABLE,step(steps,"knownStructure:P0CG48").status());
        assertTrue(step(steps,"knownStructure:nonsense").detail().contains("neither a UniProt accession nor a PDB id"));
    }
    @Test void stabilityNeedsBothAnAccessionAndAVariant(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal(null,null,null,List.of("P0CG48"),List.of(),null));
        assertEquals(WorkpadAnalysis.UNAVAILABLE,step(steps,"stability").status());
        assertTrue(step(steps,"stability").detail().contains("L99A"));
    }
    @Test void alwaysOffersTheNextSteps(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal(null,null,null,null,null,"L99A widens the cavity"));
        assertEquals(WorkpadAnalysis.MANUAL,step(steps,"benchmark").status());
        assertEquals("/app/benchmarks",step(steps,"benchmark").links().get(0).href());
        assertEquals(5,step(steps,"wetlab").links().size());
        assertEquals("/app/protein-research?stage=4",step(steps,"wetlab").links().get(4).href());
        var h=step(steps,"hypothesis");
        assertEquals(WorkpadAnalysis.MANUAL,h.status());
        assertEquals("/app/agent?question=L99A+widens+the+cavity&mode=deep",h.links().get(0).href());
        for(var s:steps)assertTrue(List.of(WorkpadAnalysis.DONE,WorkpadAnalysis.UNAVAILABLE,WorkpadAnalysis.MANUAL).contains(s.status()),s.id());
    }
    private static final String HEADER="HELIX    1   1 ARG A    5  ARG A   15  1                                  11\n"
        +"HELIX    2   2 TYR A   20  GLY A   22  5                                   3\n"
        +"SHEET    1   A 3 LYS A  43  ARG A  45  0\n"
        +"SHEET    2   A 3 THR A  51  TYR A  53 -1  N  ASP A  52   O  GLY A  44\n"
        +"SHEET    3   A 3 ILE A  58  ILE A  58 -1  N  ILE A  58   O  TYR A  53\n"
        +"ATOM      1  N   LYS A   1      35.365  22.342  -11.980  1.00 19.24           N\n";
    private ProteinSources modelSource(String pdb){
        return new ProteinSources(){
            public List<Match> search(String q){return List.of();}
            public Optional<Details> details(String a){return Optional.empty();}
            public Optional<PdbInfo> pdb(String id){return Optional.empty();}
            public Optional<String> model(String s,String i){return Optional.of(pdb);}
        };
    }
    @Test void countsHelicesAndStrandsFromTheFilesOwnRecords(){
        assertEquals(new WorkpadAnalysis.Counts(2,3),WorkpadAnalysis.secondaryStructure(HEADER));
        assertEquals(new WorkpadAnalysis.Counts(0,0),WorkpadAnalysis.secondaryStructure("ATOM      1  N   LYS A   1\n"));
    }
    @Test void comparesTheSketchWithTheSolvedFold(){
        var steps=new WorkpadAnalysis(null,modelSource(HEADER),null).analyze(new WorkpadAnalysis.Proposal(null,"beta-alpha-beta",
            Map.of("helix",1,"strand",1),List.of("1LYZ"),null,null));
        var s=step(steps,"topologyMatch");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        assertTrue(s.detail().contains("proposes 1 helices and 1 strands"),s.detail());
        assertTrue(s.detail().contains("1LYZ's header records 2 helices and 3 strands"),s.detail());
        assertTrue(s.detail().contains("simpler than the solved fold"),s.detail());
        assertTrue(s.evidence().contains("2 HELIX records and 3 SHEET records"),s.evidence());
        assertEquals("/api/structures/file/pdb/1LYZ.pdb",s.links().get(0).href());
    }
    @Test void refusesToInferSecondaryStructureFromCoordinates(){
        var steps=new WorkpadAnalysis(null,modelSource("ATOM      1  N   LYS A   1\n"),null)
            .analyze(new WorkpadAnalysis.Proposal(null,null,Map.of("helix",2),List.of("P0CG48"),null,null));
        var s=step(steps,"topologyMatch");
        assertEquals(WorkpadAnalysis.UNAVAILABLE,s.status());
        assertTrue(s.detail().contains("no HELIX or SHEET records"),s.detail());
        assertTrue(s.detail().contains("DSSP"),s.detail());
    }
    @Test void profilesTheSequenceWithTextbookConstants(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal("ACDEFGHIKLMNPQRSTVWY",null,null,null,null,null));
        var s=step(steps,"sequenceProfile");
        assertEquals(WorkpadAnalysis.DONE,s.status());
        // One of each residue: 2395.71 Da with water, net charge 0 (K+R vs D+E), GRAVY -0.490.
        assertTrue(s.detail().contains("molecular weight 2395.7 Da"),s.detail());
        assertTrue(s.detail().contains("net charge +0 at pH 7"),s.detail());
        assertTrue(s.detail().contains("GRAVY -0.490"),s.detail());
        assertTrue(s.evidence().contains("Kyte-Doolittle"),s.evidence());
    }
    @Test void anEmptyProposalStillAnswersEveryStep(){
        var steps=new WorkpadAnalysis(null,null,null).analyze(new WorkpadAnalysis.Proposal(null,null,null,null,null,null));
        // Every step answers, in this order: the fold step is unavailable upstream, so it never precedes a step that can answer.
        assertEquals(List.of("sequence","sequenceProfile","topology","topologyMatch","knownStructure","stability","fold","benchmark","wetlab","hypothesis"),
            steps.stream().map(WorkpadAnalysis.Step::id).toList());
    }
}

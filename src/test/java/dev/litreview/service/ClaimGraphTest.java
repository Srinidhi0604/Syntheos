package dev.litreview.service;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ClaimGraphTest {
    // Ubiquitin's first 20 residues, so position 10 really is G and position 11 really is K.
    private static final String SEQ="MQIFVKTLTGKTITLEVEPSD";

    private static MutationEvidence.Pin pin(String doi,String variant,int position,String reading,String quote){
        return new MutationEvidence.Pin(variant,position,"unscored",reading,reading==null?null:"cue",null,null,null,
            quote,doi,"Paper "+doi,"2024","library","abstract",null);
    }
    private static MutationEvidence.Doc doc(String doi,String text){
        Map<String,String> fields=new LinkedHashMap<>();
        fields.put("abstract",text);
        return new MutationEvidence.Doc(doi,"Paper "+doi,"2024","library",fields);
    }
    private static ClaimGraph.Graph build(List<MutationEvidence.Pin> pins,List<MutationEvidence.Doc> docs,String at){
        return ClaimGraph.build("P0CG47","UBB","Polyubiquitin-B",SEQ,docs.size(),"fp-"+at,pins,docs,at);
    }

    @Test void readsOneDirectionAndIgnoresHedgesAndSecondOutcomes(){
        assertEquals("higher",ClaimGraph.readDirection("K11R increased activity markedly.").direction());
        assertEquals("activity",ClaimGraph.readDirection("K11R increased activity markedly.").endpoint());
        assertEquals("lower",ClaimGraph.readDirection("K11R reduced binding.").direction());
        assertEquals("unchanged",ClaimGraph.readDirection("K11R showed no significant change in activity.").direction());
        assertNull(ClaimGraph.readDirection("K11R may have reduced activity."),"a hedge is not a claim");
        assertNull(ClaimGraph.readDirection("K11R reduced activity and increased binding."),"two outcomes name no single change");
        assertEquals("3.2-fold",ClaimGraph.readDirection("K11R reduced activity 3.2-fold.").magnitude());
    }

    @Test void conflictEdgesOnlyAcrossPapers(){
        var higher=pin("10.1/a","K11R",11,null,"K11R increased activity.");
        var lower=pin("10.1/b","K11R",11,null,"K11R reduced activity.");
        var g=build(List.of(higher,lower),List.of(),"t1");
        assertEquals(1,g.edges().size());
        assertEquals("direction",g.edges().get(0).kind());
        assertEquals("K11R",g.nodes().get(0).id());
        assertEquals(1,g.nodes().get(0).conflicts());
        // The same paper restating itself, and a different change, are never a disagreement.
        assertTrue(build(List.of(higher,pin("10.1/a","K11R",11,null,"K11R reduced activity.")),List.of(),"t2").edges().isEmpty());
        assertTrue(build(List.of(higher,pin("10.1/b","T9A",9,null,"T9A reduced activity.")),List.of(),"t3").edges().isEmpty());
    }

    @Test void effectSizeAndInterpretationConflicts(){
        var small=pin("10.1/a","K11R",11,null,"K11R reduced activity 2-fold.");
        var large=pin("10.1/b","K11R",11,null,"K11R reduced activity 8-fold.");
        assertEquals("effect size",build(List.of(small,large),List.of(),"t1").edges().get(0).kind());
        // Within the ratio, the same finding read twice is not a conflict.
        assertTrue(build(List.of(small,pin("10.1/b","K11R",11,null,"K11R reduced activity 3-fold.")),List.of(),"t2").edges().isEmpty());
        var harmful=pin("10.1/a","K11R",11,"harmful","K11R disrupts the chain.");
        var tolerated=pin("10.1/b","K11R",11,"tolerated","K11R is a benign polymorphism.");
        assertEquals("interpretation",build(List.of(harmful,tolerated),List.of(),"t3").edges().get(0).kind());
        // An unscored pin carries no reading of its own, so the sentence must still be read: see ClaimGraph.reading.
        var unscoredHarm=pin("10.1/a","K11R",11,null,"K11R abolished the activity of the enzyme.");
        var unscoredFine=pin("10.1/b","K11R",11,null,"K11R is a benign polymorphism.");
        var read=build(List.of(unscoredHarm,unscoredFine),List.of(),"t4");
        assertEquals("harmful",read.claims().get(0).stance());
        assertEquals("tolerated",read.claims().get(1).stance());
        assertEquals("interpretation",read.edges().get(0).kind());
        assertEquals("unclear",ClaimGraph.reading("K11R was examined in three cohorts.").direction());
        assertEquals("unclear",ClaimGraph.reading("K11R disrupts the chain but is a benign polymorphism.").direction(),
            "words from both lists leave the reading unclear");
    }

    @Test void residueMentionsCorroborateTheWrittenLetter(){
        var docs=List.of(doc("10.1/a","Ubiquitin Gly10 anchors the hinge. Ubiquitin Ala11 was also examined. The UBB residue 12 loop is mobile."));
        var g=build(List.of(),docs,"t1");
        var positions=g.mentions().stream().map(ClaimGraph.Mention::position).toList();
        assertTrue(positions.contains(10),"Gly10 matches the sequence");
        assertFalse(positions.contains(11),"Ala11 disagrees with the sequence and must be dropped");
        assertTrue(positions.contains(12),"a bare residue number is indexed");
        // A sentence already stored as a claim is not stored again as a mention.
        var withClaim=build(List.of(pin("10.1/a","G10A",10,null,"Ubiquitin G10A increased activity.")),
            List.of(doc("10.1/a","Ubiquitin G10A increased activity.")),"t2");
        assertEquals(1,withClaim.claims().size());
        assertTrue(withClaim.mentions().isEmpty());
    }

    @Test void diffsNameWhatMoved(){
        var first=build(List.of(pin("10.1/a","K11R",11,null,"K11R increased activity.")),List.of(),"t1");
        var fresh=ClaimGraph.diff(null,first);
        assertEquals(1,fresh.size());
        assertEquals("new",fresh.get(0).kind());
        assertEquals(List.of("10.1/a"),fresh.get(0).citations());

        var agreeing=build(List.of(pin("10.1/a","K11R",11,null,"K11R increased activity."),
            pin("10.1/b","K11R",11,null,"K11R increased activity.")),List.of(),"t2");
        assertEquals("reinforced",ClaimGraph.diff(first,agreeing).get(0).kind());
        assertEquals(List.of("10.1/b"),ClaimGraph.diff(first,agreeing).get(0).citations(),"only the paper that moved it is cited");

        var disputed=build(List.of(pin("10.1/a","K11R",11,null,"K11R increased activity."),
            pin("10.1/b","K11R",11,null,"K11R reduced activity.")),List.of(),"t3");
        assertEquals("weakened",ClaimGraph.diff(first,disputed).get(0).kind());
        assertEquals(List.of("10.1/b"),ClaimGraph.diff(first,disputed).get(0).citations(),"a weakened answer cites the paper that now disagrees");

        var flipped=build(List.of(pin("10.1/a","K11R",11,null,"K11R increased activity."),
            pin("10.1/b","K11R",11,null,"K11R reduced activity."),
            pin("10.1/c","K11R",11,null,"K11R reduced activity.")),List.of(),"t4");
        assertEquals("superseded",ClaimGraph.diff(first,flipped).get(0).kind());

        assertTrue(ClaimGraph.diff(first,build(List.of(pin("10.1/a","K11R",11,null,"K11R increased activity.")),List.of(),"t5")).isEmpty(),
            "an unchanged answer produces no diff");
    }

    @Test void sequenceToPdbMappingStatesEveryMismatchInsteadOfFailing(){
        var mapping=new AlphaFoldService.Mapping("pdb-residue-number-to-uniprot-sequence",0,2,2,SEQ.length(),List.of(),"note");
        var residues=List.of(new AlphaFoldService.Residue("A","10","",  "G",95.0,10),
                             new AlphaFoldService.Residue("A","11",null,"R",90.0,11));
        var hit=MutationEvidence.mapToStructure(10,SEQ,residues,mapping);
        assertTrue(hit.mapped());
        assertEquals("A",hit.chain());
        assertEquals("10",hit.pdbResidue());

        assertFalse(MutationEvidence.mapToStructure(11,SEQ,residues,mapping).mapped(),
            "the file says R where the canonical sequence says K");
        assertFalse(MutationEvidence.mapToStructure(9,SEQ,residues,mapping).mapped(),"a residue the file omits");
        assertFalse(MutationEvidence.mapToStructure(500,SEQ,residues,mapping).mapped(),"past the end of the protein");
        assertFalse(MutationEvidence.mapToStructure(10,SEQ,List.of(),mapping).mapped(),"no parsed residues");
        assertFalse(MutationEvidence.mapToStructure(10,SEQ,null,null).mapped(),"nothing parsed at all");
        for(int position:new int[]{9,11,500})
            assertNotNull(MutationEvidence.mapToStructure(position,SEQ,residues,mapping).note(),"every gap says why");
    }
}

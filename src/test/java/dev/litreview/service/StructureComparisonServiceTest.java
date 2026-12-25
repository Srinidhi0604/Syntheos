package dev.litreview.service;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class StructureComparisonServiceTest {
    @Test
    void alignsIdenticalSequencesAndSkipsMismatchesAndUnknownResidues(){
        var pairs=StructureComparisonService.align("ACDXFG","ACDEFG");
        assertEquals(5,pairs.size());
        assertEquals(0,pairs.get(0).i());
        assertEquals(0,pairs.get(0).j());
        assertTrue(pairs.stream().noneMatch(p->p.i()==3||p.j()==3));
    }

    @Test
    void globalAlignmentHandlesInsertionsAndGaps(){
        var pairs=StructureComparisonService.align("ACDEFG","ACDEFGG");
        assertEquals(6,pairs.size());
        var shifted=StructureComparisonService.align("MKLACDE","ACDE");
        assertEquals(4,shifted.size());
    }

    @Test
    void hornSuperpositionRecoversRotationAndTranslationWithZeroRmsd(){
        double angle=Math.toRadians(63);
        double c=Math.cos(angle),s=Math.sin(angle);
        double[][] r={{c,-s,0},{s,c,0},{0,0,1}};
        double[] t={3.5,-2,7};
        List<double[]> q=List.of(new double[]{0,0,0},new double[]{1,0,0},new double[]{0,1,0},new double[]{0,0,1},new double[]{1,1,1});
        List<double[]> p=new ArrayList<>();
        for(double[] v:q)p.add(new double[]{
            r[0][0]*v[0]+r[0][1]*v[1]+r[0][2]*v[2]+t[0],
            r[1][0]*v[0]+r[1][1]*v[1]+r[1][2]*v[2]+t[1],
            r[2][0]*v[0]+r[2][1]*v[1]+r[2][2]*v[2]+t[2]});
        var fit=StructureComparisonService.fit(p,q);
        double rmsd=StructureComparisonService.rmsd(fit,p,q);
        assertTrue(rmsd<1e-6,"expected zero RMSD after rotation/translation, got "+rmsd);
    }

    @Test
    void rejectsTooFewPointsAndOversizedAlignment(){
        assertThrows(IllegalArgumentException.class,()->StructureComparisonService.fit(
            List.of(new double[]{0,0,0},new double[]{1,0,0}),List.of(new double[]{0,0,0},new double[]{1,0,0})));
        assertThrows(IllegalArgumentException.class,()->StructureComparisonService.align("A".repeat(6001),"A"));
    }
}

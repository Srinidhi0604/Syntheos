package dev.litreview.service;

import org.junit.jupiter.api.Test;

import java.net.URL;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SafeProviderFetcherTest {
    @Test
    void allowlistsOnlyOfficialAlphaFoldDataUrls(){
        assertEquals("alphafold.ebi.ac.uk",SafeProviderFetcher.validate("https://alphafold.ebi.ac.uk/api/prediction/P69905",SafeProviderFetcher.ALPHAFOLD_HOSTS).getHost());
        assertEquals("alphafold.ebi.ac.uk",SafeProviderFetcher.validate("https://alphafold.ebi.ac.uk/files/AF-P69905-F1-model_v6.pdb",SafeProviderFetcher.ALPHAFOLD_HOSTS).getHost());
        for(String bad:new String[]{
            "http://alphafold.ebi.ac.uk/api/prediction/P69905",
            "https://evil.example/files/AF-P69905-F1-model_v6.pdb",
            "https://alphafold.ebi.ac.uk.evil.example/files/x.pdb",
            "https://user:pass@alphafold.ebi.ac.uk/files/x.pdb",
            "https://alphafold.ebi.ac.uk:8443/files/x.pdb",
            "https://alphafold.ebi.ac.uk/files/../../etc/passwd",
            "https://alphafold.ebi.ac.uk/files/x.pdb?redirect=https://127.0.0.1/",
            "https://alphafold.ebi.ac.uk/other/path",
            "http://127.0.0.1/files/x.pdb",
            "file:///etc/passwd"
        }){
            assertThrows(IllegalArgumentException.class,()->SafeProviderFetcher.validate(bad,SafeProviderFetcher.ALPHAFOLD_HOSTS),bad);
        }
    }
}

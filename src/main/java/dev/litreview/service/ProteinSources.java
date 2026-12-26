package dev.litreview.service;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Where facts about proteins come from: UniProt, AlphaFold DB and the Protein Data Bank. This is the seam between the structure features
 * and the outside services. {@link WebProteinSources} talks to the real services; tests use an in-memory implementation.
 * Every method runs only on user action and throws {@link Unavailable} when a service does not answer in time.
 */
public interface ProteinSources {
    default Optional<String> alignedError(String accession){return Optional.empty();}
    // Keep ACCESSION and PDB_ID identical to the copies in static/proteins.js.
    Pattern ACCESSION=Pattern.compile("[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2}");
    Pattern PDB_ID=Pattern.compile("[1-9][A-Za-z0-9]{3}");
    /** What a name or keyword may contain. */
    Pattern SAFE_QUERY=Pattern.compile("[A-Za-z0-9 .,'()\\-]{1,64}");

    /** One UniProt search hit. */
    record Match(String accession,String name,String gene,String organism,int length,int pdbCount){}
    /** AlphaFold's own summary of how sure it is: the mean confidence (pLDDT, 0-100) and the share of residues in each band. */
    record Af(double mean,double veryHigh,double confident,double low,double veryLow){}
    /** Everything known about one UniProt entry; {@code alphaFold} is null when AlphaFold has no model of exactly this entry. */
    record Details(String accession,String name,String gene,String organism,int length,String sequence,List<String> pdbIds,Af alphaFold){}
    record PdbInfo(String id,String title,String method,Double resolution){}

    /** A service could not be reached or did not answer in time. Says nothing about the protein, so callers must not cache it. */
    class Unavailable extends RuntimeException{public Unavailable(Throwable cause){super("Structure service unavailable",cause);}}

    /** Up to 8 reviewed entries for a name, gene or keyword. Throws IllegalArgumentException when the query has characters outside {@link #SAFE_QUERY}. */
    List<Match> search(String query);
    /** One entry by accession; empty when UniProt has none. Throws IllegalArgumentException for a malformed accession. */
    Optional<Details> details(String accession);
    /** Title, method and resolution of one PDB entry; empty when there is none. Throws IllegalArgumentException for a malformed ID. */
    Optional<PdbInfo> pdb(String id);
    /** The PDB-format text of a structure, for the 3D viewer: source "pdb" (a PDB ID) or "af" (a UniProt accession). Empty when there is none. */
    Optional<String> model(String source,String id);
    /** AlphaMissense's score for every single amino-acid change of a human protein, as AlphaFold DB's CSV ("R175H,0.9857,LPath" per line). Empty when there is none, as for every non-human protein. */
    default Optional<String> substitutions(String accession){return Optional.empty();}
}

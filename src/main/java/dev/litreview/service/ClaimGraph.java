package dev.litreview.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The claim graph: what each paper says about one named change of one protein, indexed by entity and by residue,
 * and where two papers disagree. Fixed rules only, no language model, so a reader can check every edge by eye.
 *
 * <p>Claims come from {@link MutationEvidence} pins, which are already corroborated against the protein's own sequence.
 * Residue mentions that name no replacement amino acid ("Arg175", "residue 175") are indexed as well, so clicking a
 * residue in 3D finds every sentence about it, but they never become claims and never make a conflict edge.
 *
 * <p>An edge is a screening cue, never a verdict: it says two papers wrote opposite directions, different magnitudes
 * or opposite readings for the same change and the same outcome. It cannot weigh methods, populations or conditions.
 */
public final class ClaimGraph {
    private ClaimGraph(){}

    /** The outcomes a direction word may be attached to. Kept identical to the list the evidence desk screens on. */
    static final List<String> ENDPOINTS=List.of("activity","binding","expression","stability","abundance","affinity","solubility");
    private static final Pattern DIRECTION=Pattern.compile(
        "\\b(increased?|higher|enhanced?|decreased?|lower|reduced?|unchanged|no (?:significant )?change in)\\s+(?:\\w+\\s+){0,2}(" +
        String.join("|",ENDPOINTS)+")\\b",Pattern.CASE_INSENSITIVE);
    /** Hedges and negations that make a directional sentence unusable as a claim. */
    private static final Pattern HEDGED=Pattern.compile("\\b(not|neither|never|without|might|may|could)\\b",Pattern.CASE_INSENSITIVE);
    /** A reported magnitude: "3.2-fold", "40%", "5x". The first one in the sentence only. */
    private static final Pattern MAGNITUDE=Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*(?:-?\\s*fold|\\s*[x×]\\b|\\s*%)",Pattern.CASE_INSENSITIVE);
    /** A residue named without a replacement: Arg175, R175 followed by nothing, "residue 175", "position 175". */
    private static final Pattern RESIDUE_MENTION=Pattern.compile(
        "(?<![A-Za-z0-9])(?:(Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val)\\s?([1-9]\\d{0,4})"
        +"|([ACDEFGHIKLMNPQRSTVWY])([1-9]\\d{0,4})"
        +"|(?:residue|position|codon|amino acid)\\s+([1-9]\\d{0,4}))(?![A-Za-z0-9])",Pattern.CASE_INSENSITIVE);
    private static final Map<String,Character> THREE=Map.ofEntries(
        Map.entry("ALA",'A'),Map.entry("ARG",'R'),Map.entry("ASN",'N'),Map.entry("ASP",'D'),Map.entry("CYS",'C'),
        Map.entry("GLN",'Q'),Map.entry("GLU",'E'),Map.entry("GLY",'G'),Map.entry("HIS",'H'),Map.entry("ILE",'I'),
        Map.entry("LEU",'L'),Map.entry("LYS",'K'),Map.entry("MET",'M'),Map.entry("PHE",'F'),Map.entry("PRO",'P'),
        Map.entry("SER",'S'),Map.entry("THR",'T'),Map.entry("TRP",'W'),Map.entry("TYR",'Y'),Map.entry("VAL",'V'));
    /** Two magnitudes disagree when one is at least this many times the other. Below it they are the same finding read twice. */
    static final double EFFECT_RATIO=2.0;
    static final int MAX_CLAIMS=600,MAX_MENTIONS=400,MAX_EDGES=300;

    /** One paper's statement about one change. {@code direction} and {@code endpoint} are null when the sentence gives no clear outcome. */
    public record Claim(String id,String doi,String title,String year,String source,String field,
                        String variant,int position,String endpoint,String direction,String magnitude,
                        String stance,String cue,String quote){}
    /** A sentence that names a residue without naming a replacement. Indexed for the 3D viewer, never used as a claim. */
    public record Mention(String id,String doi,String title,String year,String source,String field,
                          int position,String written,String quote){}
    /** One indexed change of one protein: the thing claims and edges hang off. */
    public record Node(String id,String entity,String gene,String variant,int position,
                       int claims,int conflicts,List<String> stances,List<String> papers){}
    /** Two papers that disagree. {@code kind} is direction, effect size or interpretation. */
    public record Edge(String id,String node,String variant,int position,String endpoint,String kind,
                       String reason,String left,String right){}
    /** The whole graph for one protein, as it is stored. */
    public record Graph(String accession,String gene,String protein,String builtAt,String fingerprint,int papersRead,
                        List<Node> nodes,List<Claim> claims,List<Mention> mentions,List<Edge> edges){}

    /** One change in the answer for one (change, outcome) pair since the last build. */
    public record AnswerDiff(String id,String kind,String variant,int position,String endpoint,
                             String statement,String rationale,List<String> citations){}
    /** Everything one build changed, newest first in the stored list. */
    public record DiffBatch(String at,String trigger,String fingerprint,int papersRead,List<AnswerDiff> diffs){}

    /** What the body of evidence says about one (change, outcome) pair: the direction most papers report, and who reports what. */
    record Answer(String variant,int position,String endpoint,String direction,int support,int against,
                  List<String> dois,List<String> others){}

    /* ---------- building ---------- */

    /**
     * Builds the graph from pins already corroborated against the sequence, plus the documents those pins came from
     * (scanned again for bare residue mentions). {@code sequence} corroborates a written amino-acid letter; pass "" to skip that test.
     */
    public static Graph build(String accession,String gene,String protein,String sequence,int papersRead,String fingerprint,
                              List<MutationEvidence.Pin> pins,List<MutationEvidence.Doc> docs,String builtAt){
        List<Claim> claims=new ArrayList<>();
        Set<String> seen=new LinkedHashSet<>();
        for(MutationEvidence.Pin p:pins){
            if(p.quote()==null||p.variant()==null)continue;
            if(!p.quote().toLowerCase(Locale.ROOT).contains(p.variant().toLowerCase(Locale.ROOT)))continue;
            if(claims.size()>=MAX_CLAIMS)break;
            var read=readDirection(p.quote());
            String id=hash(paper(p.doi(),p.title())+"|"+p.variant()+"|"+p.quote());
            if(!seen.add(id))continue;
            // A pin only carries a reading when an AlphaMissense landscape was loaded; the saved-passages path has none,
            // so read harmful/tolerated from the sentence here, by the same word lists and the same "any doubt, unclear" rule.
            var sense=p.reading()!=null?new Read(null,p.reading(),p.cue()):reading(p.quote());
            claims.add(new Claim(id,p.doi(),p.title(),p.year(),p.source(),p.field(),p.variant(),p.position(),
                read==null?null:read.endpoint,read==null?null:read.direction,read==null?null:read.magnitude,
                sense.direction(),sense.magnitude(),p.quote()));
        }
        List<Mention> mentions=mentions(accession,gene,protein,sequence,docs,claims);
        Map<String,Node> nodes=new LinkedHashMap<>();
        for(Claim c:claims){
            Node n=nodes.get(c.variant());
            List<String> stances=new ArrayList<>(n==null?List.of():n.stances());
            List<String> papers=new ArrayList<>(n==null?List.of():n.papers());
            if(c.stance()!=null&&!stances.contains(c.stance()))stances.add(c.stance());
            String cited=c.doi()==null||c.doi().isBlank()?c.title():c.doi();
            if(cited!=null&&!papers.contains(cited))papers.add(cited);
            nodes.put(c.variant(),new Node(c.variant(),accession,gene,c.variant(),c.position(),
                (n==null?0:n.claims())+1,0,stances,papers));
        }
        List<Edge> edges=edges(claims);
        for(Edge e:edges){
            Node n=nodes.get(e.node());
            if(n!=null)nodes.put(n.id(),new Node(n.id(),n.entity(),n.gene(),n.variant(),n.position(),
                n.claims(),n.conflicts()+1,n.stances(),n.papers()));
        }
        List<Node> ordered=new ArrayList<>(nodes.values());
        ordered.sort(Comparator.comparingInt(Node::conflicts).reversed().thenComparingInt(Node::position));
        return new Graph(accession,gene,protein,builtAt,fingerprint,papersRead,ordered,claims,mentions,edges);
    }

    record Read(String endpoint,String direction,String magnitude){}

    /** The one direction word in a sentence, or null when there is none, more than one, or a hedge that makes it unusable. */
    static Read readDirection(String quote){
        String text=quote.toLowerCase(Locale.ROOT);
        if(HEDGED.matcher(text).find())return null;
        Matcher m=DIRECTION.matcher(text);
        Read only=null;
        while(m.find()){
            if(only!=null)return null; // two outcomes in one sentence: which change they belong to is unknowable here
            if(Pattern.compile("\\b(no|without)\\s+$").matcher(text.substring(0,m.start())).find())continue;
            String cue=m.group(1),endpoint=m.group(2);
            String direction=cue.startsWith("no ")||cue.startsWith("unchanged")?"unchanged"
                :cue.matches("^(increas|higher|enhanc).*")?"higher":"lower";
            Matcher mag=MAGNITUDE.matcher(quote);
            only=new Read(endpoint,direction,mag.find()?mag.group(0).trim():null);
        }
        return only;
    }

    /**
     * Whether a sentence reads this change as harmful or tolerated, with the word that says so. Mirrors the reading
     * {@link MutationEvidence} gives a scored pin: a sentence carrying words from both lists, or neither, is unclear.
     */
    static Read reading(String quote){
        String lower=quote.toLowerCase(Locale.ROOT);
        String harmful=firstCue(lower,MutationEvidence.HARMFUL),tolerated=firstCue(lower,MutationEvidence.TOLERATED);
        if(harmful!=null&&tolerated==null)return new Read(null,"harmful",harmful);
        if(tolerated!=null&&harmful==null)return new Read(null,"tolerated",tolerated);
        return new Read(null,"unclear",null);
    }
    private static String firstCue(String lower,List<String> cues){for(String c:cues)if(lower.contains(c))return c.trim();return null;}

    /** Sentences that name a residue of this protein without naming a replacement. Bounded, and never a claim. */
    private static List<Mention> mentions(String accession,String gene,String protein,String sequence,
                                          List<MutationEvidence.Doc> docs,List<Claim> claims){
        List<Mention> out=new ArrayList<>();
        if(docs==null||docs.isEmpty())return out;
        Pattern names=MutationEvidence.nameOf(accession,protein,gene);
        String seq=sequence==null?"":sequence.toUpperCase(Locale.ROOT);
        Set<String> seen=new LinkedHashSet<>();
        Set<String> claimed=new LinkedHashSet<>();
        for(Claim c:claims)claimed.add(paper(c.doi(),c.title())+"|"+c.quote());
        for(MutationEvidence.Doc d:docs){
            boolean about=d.fields().values().stream().anyMatch(t->t!=null&&names.matcher(t).find());
            if(!about)continue;
            for(var field:d.fields().entrySet()){
                String text=field.getValue();
                if(text==null||text.isBlank())continue;
                Matcher m=RESIDUE_MENTION.matcher(text);
                while(m.find()){
                    if(out.size()>=MAX_MENTIONS)return out;
                    Integer position=null;Character letter=null;
                    if(m.group(1)!=null){letter=THREE.get(m.group(1).toUpperCase(Locale.ROOT));position=Integer.valueOf(m.group(2));}
                    else if(m.group(3)!=null){letter=Character.toUpperCase(m.group(3).charAt(0));position=Integer.valueOf(m.group(4));}
                    else if(m.group(5)!=null)position=Integer.valueOf(m.group(5));
                    if(position==null||position<1)continue;
                    // A written letter must be the one this protein really has there, exactly as a pin must.
                    if(!seq.isEmpty()){
                        if(position>seq.length())continue;
                        if(letter!=null&&seq.charAt(position-1)!=letter)continue;
                    }
                    String quote=MutationEvidence.sentence(text,m.start(),m.end());
                    if(!text.contains(quote))continue;
                    if(claimed.contains(paper(d.doi(),d.title())+"|"+quote))continue; // already indexed as a claim
                    String id=hash(paper(d.doi(),d.title())+"|"+position+"|"+quote);
                    if(!seen.add(id))continue;
                    out.add(new Mention(id,d.doi(),d.title(),d.year(),d.source(),field.getKey(),position,m.group(),quote));
                }
            }
        }
        return out;
    }

    /** Every pair of claims from different papers that disagree on the same change. */
    static List<Edge> edges(List<Claim> claims){
        List<Edge> out=new ArrayList<>();
        Set<String> seen=new LinkedHashSet<>();
        for(int i=0;i<claims.size();i++)for(int j=i+1;j<claims.size();j++){
            if(out.size()>=MAX_EDGES)return out;
            Claim a=claims.get(i),b=claims.get(j);
            if(!a.variant().equals(b.variant()))continue;
            if(paper(a.doi(),a.title()).equals(paper(b.doi(),b.title())))continue; // one paper restating itself is not a disagreement
            String kind=null,reason=null,endpoint=null;
            if(a.direction()!=null&&b.direction()!=null&&a.endpoint().equals(b.endpoint())){
                endpoint=a.endpoint();
                if(!a.direction().equals(b.direction())){
                    kind="direction";
                    reason="One paper reports "+a.direction()+" "+endpoint+", the other "+b.direction()+" "+endpoint+".";
                }else if(differ(a.magnitude(),b.magnitude())){
                    kind="effect size";
                    reason="Both report "+a.direction()+" "+endpoint+", but at "+a.magnitude()+" against "+b.magnitude()+".";
                }
            }
            if(kind==null&&isReading(a.stance())&&isReading(b.stance())&&!a.stance().equals(b.stance())){
                kind="interpretation";
                reason="One paper reads this change as "+a.stance()+" ("+a.cue()+"), the other as "+b.stance()+" ("+b.cue()+").";
            }
            if(kind==null)continue;
            String id=hash(a.id()+"|"+b.id()+"|"+kind);
            if(!seen.add(id))continue;
            out.add(new Edge(id,a.variant(),a.variant(),a.position(),endpoint,kind,reason,a.id(),b.id()));
        }
        return out;
    }
    private static boolean isReading(String stance){return "harmful".equals(stance)||"tolerated".equals(stance);}
    /** Two magnitudes differ when both were written and one is at least {@value #EFFECT_RATIO} times the other. */
    static boolean differ(String left,String right){
        Double a=number(left),b=number(right);
        if(a==null||b==null||a<=0||b<=0)return false;
        return Math.max(a,b)/Math.min(a,b)>=EFFECT_RATIO;
    }
    private static Double number(String raw){
        if(raw==null)return null;
        Matcher m=Pattern.compile("\\d+(?:\\.\\d+)?").matcher(raw);
        return m.find()?Double.valueOf(m.group()):null;
    }

    /* ---------- diffs ---------- */

    /** What the papers say for each (change, outcome) pair, and how strongly. */
    static Map<String,Answer> answers(Graph g){
        Map<String,Map<String,Set<String>>> votes=new LinkedHashMap<>();
        Map<String,int[]> where=new LinkedHashMap<>();
        for(Claim c:g.claims()){
            if(c.direction()==null)continue;
            String key=c.variant()+" · "+c.endpoint();
            String cited=c.doi()==null||c.doi().isBlank()?String.valueOf(c.title()):c.doi();
            votes.computeIfAbsent(key,k->new LinkedHashMap<>()).computeIfAbsent(c.direction(),k->new LinkedHashSet<>()).add(cited);
            where.putIfAbsent(key,new int[]{c.position()});
        }
        Map<String,Answer> out=new LinkedHashMap<>();
        for(var e:votes.entrySet()){
            String best=null;int most=0,total=0;
            for(var v:e.getValue().entrySet()){
                total+=v.getValue().size();
                if(v.getValue().size()>most){most=v.getValue().size();best=v.getKey();}
            }
            String[] parts=e.getKey().split(" · ",2);
            List<String> dois=new ArrayList<>(e.getValue().getOrDefault(best,Set.of())),others=new ArrayList<>();
            for(var v:e.getValue().entrySet())if(!v.getKey().equals(best))others.addAll(v.getValue());
            out.put(e.getKey(),new Answer(parts[0],where.get(e.getKey())[0],parts[1],best,most,total-most,dois,others));
        }
        return out;
    }

    /**
     * How this build's answers changed against the last one. {@code before} may be null: then every answer is new.
     * Citations are the DOIs that now support the answer, so a reader can go straight to the papers that moved it.
     */
    public static List<AnswerDiff> diff(Graph before,Graph after){
        Map<String,Answer> old=before==null?Map.of():answers(before),now=answers(after);
        List<AnswerDiff> out=new ArrayList<>();
        for(var e:now.entrySet()){
            Answer a=e.getValue(),b=old.get(e.getKey());
            String kind,rationale;
            List<String> citations;
            if(b==null){
                kind="new";
                rationale=count(a.support(),"paper","papers")+(a.support()==1?" now reports ":" now report ")+a.direction()+" "
                    +a.endpoint()+" for "+a.variant()+(a.against()>0?", against "+a.against()+" reporting otherwise.":".");
                citations=new ArrayList<>(a.dois());
            }else if(!a.direction().equals(b.direction())){
                kind="superseded";
                rationale="The reported direction moved from "+b.direction()+" to "+a.direction()+" as "
                    +a.support()+" of "+(a.support()+a.against())+" papers now report "+a.direction()+" "+a.endpoint()+".";
                // The papers that carry the new direction are the ones that moved the answer.
                citations=new ArrayList<>(a.dois());citations.removeAll(b.dois());
                if(citations.isEmpty())citations=new ArrayList<>(a.dois());
            }else if(a.against()>b.against()){
                int more=a.against()-b.against();
                kind="weakened";
                rationale=count(more,"further paper disagrees","further papers disagree")+" with "+a.direction()+" "
                    +a.endpoint()+" for "+a.variant()+"; "+count(a.support(),"paper","papers")
                    +(a.support()==1?" still reports it.":" still report it.");
                // Cite the papers that now disagree, not the ones that still support the answer.
                citations=new ArrayList<>(a.others());citations.removeAll(b.others());
                if(citations.isEmpty())citations=new ArrayList<>(a.others());
            }else if(a.support()>b.support()){
                int more=a.support()-b.support();
                kind="reinforced";
                rationale=count(more,"further paper reports","further papers report")+" "+a.direction()+" "+a.endpoint()
                    +" for "+a.variant()+", now "+a.support()+" in all.";
                citations=new ArrayList<>(a.dois());citations.removeAll(b.dois());
                if(citations.isEmpty())citations=new ArrayList<>(a.dois());
            }else continue; // nothing moved for this answer
            out.add(new AnswerDiff(hash(e.getKey()+"|"+kind+"|"+after.builtAt()),kind,a.variant(),a.position(),a.endpoint(),
                a.variant()+" "+a.direction()+" "+a.endpoint(),rationale,List.copyOf(citations)));
        }
        return out;
    }

    /** "1 paper" / "3 papers", with the verb already agreeing in the caller's two phrasings. */
    private static String count(int n,String one,String many){return n+" "+(n==1?one:many);}
    static String key(String doi){return doi==null?"":doi.trim().toLowerCase(Locale.ROOT);}
    /** Which paper a claim came from. A paper ingested as a PDF has no DOI, so its title is its identity. */
    static String paper(String doi,String title){
        String id=key(doi);
        return id.isEmpty()?"title:"+(title==null?"":title.trim().toLowerCase(Locale.ROOT)):id;
    }
    /** A short stable id for a claim, mention, edge or diff, so the browser can key rows across refreshes. */
    static String hash(String text){
        long h=1125899906842597L;
        for(int i=0;i<text.length();i++)h=31*h+text.charAt(i);
        return Long.toHexString(h);
    }
}

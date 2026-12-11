package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;

public class Paper {
    private String id=java.util.UUID.randomUUID().toString(), fullText="", sourceUrl="", retrievalStatus="Not retrieved", extractionMode="", originalBibtex="";
    private boolean metadataVerified=false;
    private String requestedTitle="", citationWarning="";
    private String requestedDoi="", zoteroKey="";
    public String getZoteroKey(){return zoteroKey;} public void setZoteroKey(String value){zoteroKey=value==null?"":value;}
    private String venue="", openAccessUrl="";
    private int citedBy=0;
    public String getVenue(){return venue;} public void setVenue(String v){venue=v==null?"":v;}
    public String getOpenAccessUrl(){return openAccessUrl;} public void setOpenAccessUrl(String v){openAccessUrl=v==null?"":v;}
    public int getCitedBy(){return citedBy;} public void setCitedBy(int v){citedBy=v;}
    public String getRequestedDoi(){return requestedDoi;} public void setRequestedDoi(String v){requestedDoi=v;}
    public String getRequestedTitle(){return requestedTitle;} public void setRequestedTitle(String v){requestedTitle=v;}
    public String getCitationWarning(){return citationWarning;} public void setCitationWarning(String v){citationWarning=v;}
    public String getId(){return id;} public void setId(String v){id=v;}
    public String getFullText(){return fullText;} public void setFullText(String v){fullText=v;}
    public String getSourceUrl(){return sourceUrl;} public void setSourceUrl(String v){sourceUrl=v;}
    public String getRetrievalStatus(){return retrievalStatus;} public void setRetrievalStatus(String v){retrievalStatus=v;}
    public String getExtractionMode(){return extractionMode;} public void setExtractionMode(String v){extractionMode=v;}
    public String getOriginalBibtex(){return originalBibtex;} public void setOriginalBibtex(String v){originalBibtex=v;}
    public boolean isMetadataVerified(){return metadataVerified;} public void setMetadataVerified(boolean v){metadataVerified=v;}
    private String title = "Untitled paper", authors = "Unknown authors", year = "—", doi = "";
    private List<Insight> insights = new ArrayList<>();
    private List<String> tags = new ArrayList<>();
    public List<String> getTags(){return tags;} public void setTags(List<String> v){tags=v==null?new ArrayList<>():v;}
    private String sourceFile = "";
    private String abstractText = "", conclusionText = "";
    private String conclusionLabel = "Paper Conclusion";
    public Paper() {}
    /** What reports cite this record by: its DOI, else "pmid:N" or "nct:NCT…" from the source URL, else "lib:…" from its id (uploads). */
    @com.fasterxml.jackson.annotation.JsonProperty(access=com.fasterxml.jackson.annotation.JsonProperty.Access.READ_ONLY)
    public String getCiteKey(){
        if(doi!=null&&!doi.isBlank())return doi;
        var m=java.util.regex.Pattern.compile("pubmed\\.ncbi\\.nlm\\.nih\\.gov/(\\d+)|clinicaltrials\\.gov/study/(NCT\\d+)").matcher(sourceUrl==null?"":sourceUrl);
        if(!m.find())return "lib:"+id.replace("-","").substring(0,Math.min(8,id.replace("-","").length()));
        return m.group(1)!=null?"pmid:"+m.group(1):"nct:"+m.group(2);
    }
    /** Where a reader can open this record. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public String getLink(){return doi!=null&&!doi.isBlank()?"https://doi.org/"+doi:sourceUrl==null?"":sourceUrl;}
    public Paper(String title, String authors, String year, String doi) { this.title=title; this.authors=authors; this.year=year; this.doi=doi; }
    public String getTitle(){return title;} public void setTitle(String v){title=v;}
    public String getAuthors(){return authors;} public void setAuthors(String v){authors=v;}
    public String getYear(){return year;} public void setYear(String v){year=v;}
    public String getDoi(){return doi;} public void setDoi(String v){doi=v;}
    public List<Insight> getInsights(){return insights;} public void setInsights(List<Insight> v){insights=v;}
    public String getSourceFile(){return sourceFile;} public void setSourceFile(String v){sourceFile=v;}
    public String getAbstractText(){return abstractText;} public void setAbstractText(String v){abstractText=v;}
    public String getConclusionText(){return conclusionText;} public void setConclusionText(String v){conclusionText=v;}
    public String getConclusionLabel(){return conclusionLabel;} public void setConclusionLabel(String v){conclusionLabel=v;}
}

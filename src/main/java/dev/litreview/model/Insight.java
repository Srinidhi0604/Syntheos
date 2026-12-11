package dev.litreview.model;

public class Insight {
    private String field, value, evidence, doi;
    public Insight() {}
    public Insight(String field, String value, String evidence, String doi){this.field=field;this.value=value;this.evidence=evidence;this.doi=doi;}
    public String getField(){return field;} public void setField(String v){field=v;}
    public String getValue(){return value;} public void setValue(String v){value=v;}
    public String getEvidence(){return evidence;} public void setEvidence(String v){evidence=v;}
    public String getDoi(){return doi;} public void setDoi(String v){doi=v;}
}

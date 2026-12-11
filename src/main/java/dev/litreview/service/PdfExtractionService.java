package dev.litreview.service;

import dev.litreview.model.*;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import java.io.*;
import java.util.*;
import java.util.regex.*;

@Service
public class PdfExtractionService {
    private final LlmExtractionService llm;
    public PdfExtractionService(LlmExtractionService llm){this.llm=llm;}
    public Paper process(Paper paper, MultipartFile file) throws IOException {
        return process(paper,file.getBytes(),file.getOriginalFilename());
    }
    public Paper process(Paper paper, byte[] pdfBytes, String sourceFile) throws IOException {
        String text;
        try(PDDocument doc=Loader.loadPDF(pdfBytes)) { PDFTextStripper stripper=new PDFTextStripper();text=stripper.getText(doc); }
        if(text.trim().length()<80)throw new IOException("No readable PDF text. This file needs OCR before extraction.");
        paper.setFullText(text);
        {
            Matcher doi=Pattern.compile("(?i)10\\.\\d{4,9}/[-._;()/:A-Z0-9]+").matcher(text.substring(0,Math.min(3500,text.length())));
            if(doi.find()){
                String embedded=doi.group().replaceAll("[.,;]+$","");
                if(!paper.getDoi().isBlank()&&!paper.getDoi().equalsIgnoreCase(embedded)){
                    paper.setRequestedDoi(paper.getDoi());paper.setCitationWarning("PDF DOI differs from supplied DOI "+paper.getDoi()+". Embedded DOI retained; confirm the paper identity.");paper.setMetadataVerified(false);
                }
                paper.setDoi(embedded);
            }
        }
        if(paper.getTitle().startsWith("PDF paper"))paper.setTitle(sourceFile==null?"Uploaded paper":sourceFile.replaceFirst("(?i)\\.pdf$",""));
        try{java.nio.file.Path dir=java.nio.file.Path.of("data","pdfs");java.nio.file.Files.createDirectories(dir);java.nio.file.Files.write(dir.resolve(paper.getId()+".pdf"),pdfBytes);}catch(IOException e){throw new IOException("Cannot store source PDF",e);}
        paper.setSourceFile(sourceFile);
        String abstractText=section(text,"abstract",List.of("introduction","keywords"));
        String results=section(text,"results",List.of("discussion","conclusion"));
        String discussion=section(text,"discussion|discussion and conclusions",List.of("conclusions?(?: and future work)?","limitations?|threats to validity","references(?: and notes)?","acknowledgments?"));
        String limitations=section(text,"limitations?|study limitations|threats to validity",List.of("future work|future directions|future research","conclusions?(?: and future work)?","references(?: and notes)?","acknowledgments?"));
        String futureWork=section(text,"future work|future directions|future research",List.of("references(?: and notes)?","acknowledgments?","appendix"));
        String conclusion=section(text,"conclusions?(?: and future work)?",List.of("references(?: and notes)?","acknowledgments?"));
        if(conclusion.isBlank()) {
            conclusion=section(text,"discussion|summary|concluding remarks",List.of("references(?: and notes)?","acknowledgments?","appendix"));
            if(!conclusion.isBlank()) paper.setConclusionLabel("Discussion / Summary");
        }
        if(conclusion.isBlank()) paper.setConclusionLabel("No labeled conclusion found");
        if(abstractText.length()>8000)abstractText="";
        if(conclusion.length()>14000){conclusion="";paper.setConclusionLabel("Section boundary uncertain; inspect PDF");}
        if(paper.getAbstractText().length()>8000)paper.setAbstractText("");
        if(!abstractText.isBlank()) paper.setAbstractText(abstractText);
        paper.setConclusionText(conclusion);
        if(abstractText.isBlank()&&results.isBlank()&&conclusion.isBlank()) abstractText=text.substring(0,Math.min(text.length(),12000));
        String conclusionContext=conclusion;
        paper.setInsights(llm.extract(paper.getDoi(),abstractText,results,discussion,limitations,futureWork,conclusionContext));
        paper.setExtractionMode(llm.lastMode());
        paper.setRetrievalStatus(conclusion.isBlank()?"Full text available; no labeled conclusion":"Full text and conclusion available");
        return paper;
    }
    private String section(String text,String heading,List<String> stops){
        Matcher m=heading(heading).matcher(text);
        if(!m.find()) return "";
        int start=m.end(), end=text.length();
        Matcher numbered=Pattern.compile("(?m)^[\\t ]*(?:[1-9]\\d*(?:\\.\\d+)*[.)]?|[IVX]+[.)])[\\t ]+[A-Z][^\\r\\n]{0,100}$").matcher(text);
        if(numbered.find(start))end=Math.min(end,numbered.start());
        List<String> boundaries=new ArrayList<>(stops);boundaries.addAll(List.of("references(?: and notes)?","acknowledg(?:e)?ments?","appendi(?:x|ces)"));
        for(String stop:boundaries){Matcher next=heading(stop).matcher(text);if(next.find(start))end=Math.min(end,next.start());}
        return text.substring(start,end).replaceAll("\\s+"," ").trim();
    }
    private Pattern heading(String name){return Pattern.compile("(?im)^[\\t ]*(?:(?:\\d+(?:\\.\\d+)*|[IVX]+)[.)]?[\\t ]+)?(?:"+name+")[\\t ]*(?:[:.\\u2014\\u2013-][\\t ]*|$)");}
    public String labeled(String text,String name){return section(text,name,List.of("introduction","methods?|methodology","results?|findings","discussion","limitations?","future work|future directions","conclusions?"));}
}

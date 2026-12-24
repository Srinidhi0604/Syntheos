package dev.litreview.web;

import dev.litreview.service.OcrService;
import dev.litreview.service.WorkpadAnalysis;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseBody;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

/** The Workpad page (sketch canvas) and its OCR endpoint. Protein data comes from StructureController. */
@Controller
public class WorkpadController {
    static final int MAX_BYTES=8*1024*1024;
    static final String NOT_CONFIGURED="OCR is not configured. Set SYNTHEOS_OCR_URL to an OpenAI-compatible server running deepseek-ai/DeepSeek-OCR (see tools/ocr/README.md).";
    private final OcrService ocr;
    private final WorkpadAnalysis analysis;
    public WorkpadController(OcrService ocr,WorkpadAnalysis analysis){this.ocr=ocr;this.analysis=analysis;}

    @GetMapping("/api/usage/providers")
    @ResponseBody
    public ResponseEntity<?> providerUsage(){
        try{return ResponseEntity.ok(dev.litreview.service.ProviderLedger.summary());}
        catch(Exception e){return ResponseEntity.status(503).body(Map.of("error","Counters unavailable"));}
    }

    @GetMapping("/api/usage/gemini")
    @ResponseBody
    public ResponseEntity<?> quota(){
        try{return ResponseEntity.ok(dev.litreview.service.AiProvider.quota());}
        catch(Exception e){return ResponseEntity.status(503).build();}
    }

    @GetMapping("/app/workpad")
    public String page(Model model){model.addAttribute("nav","workpad");return "workpad";}

    /** Body {"image":"data:image/png;base64,..."}; see the README for the response shapes. */
    @PostMapping("/api/workpad/ocr")
    @ResponseBody
    public ResponseEntity<Map<String,Object>> ocr(@RequestBody(required=false) Map<String,Object> body){
        Object image=body==null?null:body.get("image");
        OcrService.Mode mode=OcrService.Mode.of(body==null?null:String.valueOf(body.get("mode")));
        if(!(image instanceof String uri)||uri.isBlank())return bad("Missing image");
        String prefix=uri.startsWith("data:image/png;base64,")?"data:image/png;base64,":uri.startsWith("data:image/jpeg;base64,")?"data:image/jpeg;base64,":null;
        if(prefix==null)return bad("Image must be a data:image/png or data:image/jpeg base64 URI");
        String b64=uri.substring(prefix.length());
        if(b64.length()>(MAX_BYTES/3+1)*4+16)return bad("Image is larger than 8 MB");
        byte[] bytes;
        try{bytes=Base64.getDecoder().decode(b64.replaceAll("\\s",""));}catch(IllegalArgumentException e){return bad("Image is not valid base64");}
        if(bytes.length==0)return bad("Image is empty");
        if(bytes.length>MAX_BYTES)return bad("Image is larger than 8 MB");
        Map<String,Object> out=new LinkedHashMap<>();
        if(!ocr.configured()){
            out.put("configured",false);out.put("engine",null);out.put("text","");out.put("mode",mode.wire());out.put("error",NOT_CONFIGURED);
            return ResponseEntity.ok(out);
        }
        out.put("configured",true);
        try{
            var r=ocr.recognize(uri,mode);
            out.put("engine",OcrService.ENGINE);out.put("model",r.model());out.put("mode",r.mode().wire());out.put("text",r.text());out.put("regions",r.regions());
            return ResponseEntity.ok(out);
        }catch(OcrService.OcrException e){
            out.put("mode",mode.wire());out.put("error",e.getMessage());
            return ResponseEntity.status(502).body(out);
        }
    }
    /** Analyzes a structure drawn on the Workpad: see {@link WorkpadAnalysis}. Every step is independent, so this answers 200 even when services are down. */
    @PostMapping("/api/workpad/structure")
    @ResponseBody
    public ResponseEntity<Map<String,Object>> structure(@RequestBody(required=false) Map<String,Object> body){
        return ResponseEntity.ok(Map.of("steps",analysis.analyze(proposal(body))));
    }

    @PostMapping(value="/api/workpad/stream",produces="application/x-ndjson")
    @ResponseBody
    public org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody stream(@RequestBody Map<String,Object> body){
        var proposal=proposal(body);
        return output->{
            var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
            try(var receipt=new dev.litreview.service.SourceReceipt()){
            analysis.analyze(proposal,step->{
                try{
                    var sources=receipt.drain();
                    com.fasterxml.jackson.databind.node.ObjectNode record=mapper.valueToTree(step);
                    if(!sources.isEmpty())record.set("sourcesSincePreviousStep",mapper.valueToTree(sources));
                    output.write(mapper.writeValueAsBytes(record));
                    output.write(10);
                    output.flush();
                }catch(java.io.IOException e){throw new java.io.UncheckedIOException(e);}
            });
            }
        };
    }

    private WorkpadAnalysis.Proposal proposal(Map<String,Object> body){
        Map<String,Object> in=body==null?Map.of():body;
        var proposal=new WorkpadAnalysis.Proposal(text(in.get("sequence")),text(in.get("topology")),counts(in.get("elements")),
            strings(in.get("proteins")),strings(in.get("variants")),text(in.get("hypothesis")));
        return proposal;
    }

    private static String text(Object v){return v instanceof String s&&!s.isBlank()?s:null;}
    private static List<String> strings(Object v){
        if(!(v instanceof List<?> l))return List.of();
        var out=new ArrayList<String>();
        for(Object o:l)if(o!=null&&!String.valueOf(o).isBlank())out.add(String.valueOf(o));
        return List.copyOf(out);
    }
    private static Map<String,Integer> counts(Object v){
        if(!(v instanceof Map<?,?> m))return Map.of();
        var out=new LinkedHashMap<String,Integer>();
        for(var e:m.entrySet()){
            if(e.getValue() instanceof Number n)out.put(String.valueOf(e.getKey()),n.intValue());
            else try{out.put(String.valueOf(e.getKey()),Integer.parseInt(String.valueOf(e.getValue()).strip()));}catch(NumberFormatException ignored){/* a non-numeric count is left out of the totals */}
        }
        return out;
    }

    private static ResponseEntity<Map<String,Object>> bad(String m){return ResponseEntity.badRequest().body(Map.of("error",m));}
}

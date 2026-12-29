package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Note;
import dev.litreview.research.ResearchRun;
import dev.litreview.service.AiProvider;
import dev.litreview.service.NotesService;
import dev.litreview.service.WorkspaceService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.*;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@Controller
public class NotesController {
    record Edit(int revision, String title, String text, List<Note.Part> parts) {}
    record Confirm(int revision, boolean confirmed) {}
    record Send(int revision, String part, String mode) {}
    private final NotesService notes;
    private final ResearchRun research;
    private final WorkspaceService workspace;
    /** Spring's stand-in for whichever request is being answered. */
    private final HttpServletRequest request;
    private final ObjectMapper mapper = new ObjectMapper();
    public NotesController(NotesService notes, ResearchRun research, WorkspaceService workspace, HttpServletRequest request) { this.notes = notes; this.research = research; this.workspace = workspace; this.request = request; }

    @GetMapping("/app/notes") public String page() { return "notes"; }

    @GetMapping("/api/notes") @ResponseBody public Map<String, Object> list() {
        String owner = SignedIn.email(request);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("signedIn", !owner.isEmpty());
        out.put("reader", Map.of("ready", notes.readerReady(), "provider", notes.readerProvider(), "reason", notes.readerReady() ? "" : NotesService.NOT_SET_UP));
        AiProvider.Config agnes = AiProvider.notesAgnes();
        out.put("agent", Map.of("ready", agnes.problem().isBlank(), "reason", agnes.problem(), "model", agnes.model()));
        out.put("notes", owner.isEmpty() ? List.of() : notes.list(owner).stream().map(n -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", n.id); m.put("title", n.title); m.put("created", n.created); m.put("updated", n.updated); m.put("status", n.status);
            m.put("message", n.message); m.put("retryAt", n.retryAt); m.put("pageCount", n.pages.size()); m.put("confirmed", n.confirmed);
            return m;
        }).toList());
        return out;
    }
    @PostMapping(value = "/api/notes", consumes = MediaType.MULTIPART_FORM_DATA_VALUE) @ResponseBody
    public ResponseEntity<Object> upload(@RequestParam("files") List<MultipartFile> files) throws IOException {
        String owner = owner();
        if (files.stream().mapToLong(MultipartFile::getSize).sum() > 40L << 20) throw new IllegalArgumentException("These files are over 40 MB together. Upload fewer pages, or smaller photos.");
        List<Map.Entry<String, byte[]>> read = new ArrayList<>();
        for (MultipartFile f : files) if (!f.isEmpty()) read.add(Map.entry(Optional.ofNullable(f.getOriginalFilename()).filter(x -> !x.isBlank()).orElse("Notes"), f.getBytes()));
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(view(notes.create(owner, read)));
    }
    @GetMapping("/api/notes/{id}/bundle")
    public ResponseEntity<byte[]> bundle(@PathVariable UUID id, @RequestParam int revision) throws IOException {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=syntheos-note.zip")
                .contentType(MediaType.APPLICATION_OCTET_STREAM).body(notes.bundle(owner(), id, revision));
    }
    @PostMapping(value="/api/notes/import", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseBody public Object restore(@RequestParam("file") MultipartFile file) throws IOException {
        String account = owner();
        if (file.getSize() > (40L << 20)) throw new IllegalArgumentException("Note packages must be under 40 MB.");
        return view(notes.importBundle(account, file.getInputStream()));
    }
    @PostMapping("/api/notes/example")
    @ResponseBody public Object example() throws IOException {
        String account = owner();
        var sample = new org.springframework.core.io.ClassPathResource("shared-notes/ubiquitin-1ubq.zip");
        if (!sample.exists()) throw new IllegalStateException("The example is unavailable on this installation.");
        return view(notes.importBundle(account, sample.getInputStream()));
    }
    @PostMapping("/api/notes/blank") @ResponseBody public Object blank(@RequestBody Map<String, String> body) throws IOException { return view(notes.blank(owner(), body.get("title"))); }
    @GetMapping("/api/notes/{id}") @ResponseBody public Object note(@PathVariable UUID id) { return view(notes.find(owner(), id)); }
    @PutMapping("/api/notes/{id}") @ResponseBody public Object edit(@PathVariable UUID id, @RequestBody Edit e) throws IOException { return view(notes.edit(owner(), id, e.revision, e.title, e.text, e.parts)); }
    @PostMapping("/api/notes/{id}/confirm") @ResponseBody public Object confirm(@PathVariable UUID id, @RequestBody Confirm c) throws IOException { return view(notes.confirm(owner(), id, c.revision, c.confirmed)); }
    @PostMapping("/api/notes/{id}/retry") @ResponseBody public Object retry(@PathVariable UUID id) throws IOException { return view(notes.retry(owner(), id)); }
    @PostMapping("/api/notes/{id}/type") @ResponseBody public Object type(@PathVariable UUID id) throws IOException { return view(notes.type(owner(), id)); }
    @DeleteMapping("/api/notes/{id}") @ResponseBody public Object delete(@PathVariable UUID id) throws IOException { notes.delete(owner(), id); return Map.of("removed", true); }
    @GetMapping("/api/notes/{id}/pages/{number}") public ResponseEntity<byte[]> image(@PathVariable UUID id, @PathVariable int number) throws IOException {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(notes.page(owner(), id, number));
    }

    @GetMapping("/api/notes/{id}/notes.md") public ResponseEntity<String> download(@PathVariable UUID id, @RequestParam(defaultValue = "") String part) {
        Note n = confirmed(notes.find(owner(), id));
        String name = n.title.replaceAll("[^A-Za-z0-9 _-]", "").trim();
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + (name.isEmpty() ? "notes" : name) + ".md\"")
                .contentType(MediaType.parseMediaType("text/markdown;charset=UTF-8")).body(NotesService.markdown(n, n.parts.stream().filter(p -> p.id.equals(part) && p.kind.equals("hypothesis")).findFirst().orElse(null)));
    }
    @PostMapping("/api/notes/{id}/send") @ResponseBody public Map<String, String> send(@PathVariable UUID id, @RequestBody Send s) {
        String owner = owner();
        Note n = confirmed(notes.find(owner, id));
        if (n.revision != s.revision) throw new ConcurrentModificationException("These notes were changed in another tab. Reload to see the latest text.");
        Note.Part chosen = n.parts.stream().filter(p -> p.id.equals(s.part) && p.kind.equals("hypothesis")).findFirst().orElseThrow(() -> new IllegalArgumentException("Choose one hypothesis first."));
        if (chosen.text.contains("[unclear]")) throw new IllegalArgumentException("Replace [unclear] in the hypothesis first, so the agent searches for the right thing.");
        AiProvider.Config agnes = AiProvider.notesAgnes();
        if (!agnes.problem().isBlank()) throw new IllegalStateException(agnes.problem());
        var session = research.startFromNotes(chosen.text, "deep".equals(s.mode) ? "deep" : "balanced", "research", false, "", "", owner, NotesService.markdown(n, chosen), n.id);
        return Map.of("id", session.id, "url", "/app/agent?session=" + session.id);
    }

    private String owner() {
        String owner = SignedIn.email(request);
        if (owner.isEmpty()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use handwritten notes.");
        return owner;
    }
    private static Note confirmed(Note n) {
        if (!n.confirmed) throw new IllegalStateException("Check the text and confirm it first.");
        return n;
    }
    private Map<String, Object> view(Note n) {
        Map<String, Object> m = mapper.convertValue(n, new com.fasterxml.jackson.core.type.TypeReference<LinkedHashMap<String, Object>>() {});
        m.keySet().removeAll(Set.of("owner", "fingerprint", "attempts", "readerProvider"));
        if (n.readBy.startsWith("gemini")) m.put("readBy", "handwriting");// which model it was stays in note.json and the logs
        m.put("unclear", n.text.split(java.util.regex.Pattern.quote("[unclear]"), -1).length - 1);
        m.put("runs", workspace.sessions().stream().filter(s -> s.noteId.equals(n.id) && s.owner.equals(n.owner)).map(s -> Map.of("id", s.id, "question", s.question, "created", s.created)).toList());
        return m;
    }

    @ExceptionHandler(IllegalArgumentException.class) ResponseEntity<?> bad(IllegalArgumentException e) { return say(400, e); }
    @ExceptionHandler({IllegalStateException.class, ConcurrentModificationException.class}) ResponseEntity<?> conflict(RuntimeException e) { return say(409, e); }
    private static ResponseEntity<?> say(int status, Exception e) { return ResponseEntity.status(status).body(Map.of("message", e.getMessage())); }
}

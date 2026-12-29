package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Note;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Handwritten notes: one folder per note, read one at a time in the background, visible only to the email that made them.
 *  Throws NoSuchElementException for a note that is not this person's, IllegalArgumentException for bad input and IllegalStateException when the note is not in a state for it. */
@Service
public class NotesService {
    public static final String NOT_SET_UP = "Reading pages is not set up on this computer yet. You can still type or paste notes.";
    private static final String QUICK = "This was a quick reading, because the careful reader was not available. Check numbers, variants and sequences letter by letter.";
    private static final int MAX_ATTEMPTS = 8;
    /** How often a waiting note is checked. A timer does not advance while the machine sleeps, so retryAt is the truth and the timer only the fast path. */
    private static final long SWEEP_SECONDS = 60;
    private static final System.Logger LOG = System.getLogger(NotesService.class.getName());
    private final Path dir;
    private final NoteReader reader;
    private final WorkspaceService workspace;
    private final JsonStore store = new JsonStore(new ObjectMapper(), true);
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "notes-reader"); t.setDaemon(true); return t; });

    @Autowired public NotesService(WorkspaceService workspace) {
        this(workspace, Path.of("data", "notes"), NoteReader.configured(Path.of("data","notes")));
    }
    NotesService(WorkspaceService workspace, Path dir, NoteReader reader) { this.workspace = workspace; this.dir = dir; this.reader = reader; }

    /** Picks up what a restart interrupted. */
    @PostConstruct synchronized void resume() {
        for (Note n : all()) if (Set.of("queued", "reading", "waiting").contains(n.status)) schedule(n.id, n.status.equals("waiting") && n.retryAt != null ? Instant.parse(n.retryAt) : Instant.now());
        worker.scheduleAtFixedRate(this::sweep, SWEEP_SECONDS, SWEEP_SECONDS, TimeUnit.SECONDS);
    }
    /** Continues every waiting note whose time has come. read() ignores one that is not due, deleted or typed, so an extra call is harmless. */
    void sweep() {
        try {
            for (Note n : due()) read(n.id);
        } catch (RuntimeException e) { LOG.log(System.Logger.Level.WARNING, "Checking the waiting notes failed", e); }// an exception that got out would end the sweeps for good
    }
    private synchronized List<Note> due() { return all().stream().filter(n -> n.status.equals("waiting") && n.retryAt != null && !Instant.parse(n.retryAt).isAfter(Instant.now())).toList(); }
    @PreDestroy void stop() { worker.shutdownNow(); }

    public String readerProvider() { return reader.provider(); }
    public boolean readerReady() { return reader.ready(); }
    public synchronized List<Note> list(String owner) {
        return all().stream().filter(n -> n.owner.equals(owner)).sorted(Comparator.comparing((Note n) -> n.created).reversed()).toList();
    }
    public synchronized Note find(String owner, UUID id) {
        Note n = load(id.toString());
        if (n == null || !n.owner.equals(owner)) throw new NoSuchElementException();
        return n;
    }
    public byte[] page(String owner, UUID id, int number) throws IOException {
        if (find(owner, id).pages.stream().noneMatch(p -> p.number == number)) throw new NoSuchElementException();
        return Files.readAllBytes(image(id.toString(), number));
    }

    /** files maps each file's name to its bytes, in page order. */
    public Note create(String owner, List<Map.Entry<String, byte[]>> files) throws IOException {
        NotePages.Upload upload = NotePages.read(files.stream().map(f -> new NotePages.Source(f.getKey(), f.getValue())).toList());
        boolean writing = upload.pages().stream().anyMatch(p -> !p.blank());
        if (!writing && upload.typed().isBlank()) throw new IllegalArgumentException("Every page looks blank. Check the photos and try again.");
        if (writing && !reader.ready()) throw new IllegalStateException(NOT_SET_UP);
        Note n = new Note();
        n.owner = owner;
        n.readerProvider = reader.provider();
        n.files = files.stream().map(Map.Entry::getKey).toList();
        n.title = clip(n.files.get(0).replaceFirst("\\.[A-Za-z0-9]{1,5}$", ""), 120);
        n.fingerprint = fingerprint(files);
        n.text = n.typed = upload.typed();
        for (NotePages.Image image : upload.pages()) {
            Note.Page p = new Note.Page();
            p.number = n.pages.size() + 1; p.width = image.width(); p.height = image.height(); p.blank = image.blank();
            n.pages.add(p);
            store.writeBytes(image(n.id, p.number), image.jpeg());
        }
        List<Note.Part> found = writing ? List.of() : NoteParts.find(n.text);// before taking the lock: this can be slow on a long text
        synchronized (this) {
            Optional<Note> earlier = all().stream().filter(o -> o.owner.equals(owner) && o.fingerprint.equals(n.fingerprint) && o.status.equals("ready") && (o.readBy.startsWith("gemini") || o.readBy.startsWith("agnes-"))).findFirst();
            if (!writing) { n.status = "ready"; n.readBy = "Word file"; n.parts = found; }
            else if (earlier.isPresent()) {
                Note o = earlier.get();
                n.status = "ready"; n.readBy = o.readBy; n.reusedFrom = o.title; n.text = o.text; n.parts = o.parts;
                n.quickReading = o.quickReading; n.message = o.quickReading ? QUICK : o.message;// as accurate as the reading it copies; notes saved before the flag hold the warning in message only
            }
            save(n);
        }
        if (n.status.equals("queued")) schedule(n.id, Instant.now());
        return n;
    }
    public byte[] bundle(String owner, UUID id, int revision) throws IOException {
        Note n;
        synchronized (this) { n = current(owner, id, revision); }
        if (!n.confirmed || !n.status.equals("ready")) throw new IllegalStateException("Review and confirm the note first.");
        var images = new ArrayList<byte[]>();
        for (var page : n.pages) images.add(Files.readAllBytes(image(n.id, page.number)));
        return NoteBundle.pack(n, images);
    }

    public Note importBundle(String owner, java.io.InputStream input) throws IOException {
        var copy = NoteBundle.unpack(input);
        Note n = copy.note();
        n.owner = owner;
        for (var image : copy.pages()) {
            var page = new Note.Page();
            page.number = n.pages.size()+1;
            page.width = image.width(); page.height = image.height(); page.blank = image.blank();
            n.pages.add(page);
            store.writeBytes(image(n.id, page.number), image.jpeg());
        }
        save(n);
        return n;
    }

    public synchronized Note blank(String owner, String title) throws IOException {
        Note n = new Note();
        n.owner = owner; n.title = title(title, "Typed notes"); n.status = "ready"; n.readBy = "you";
        save(n);
        return n;
    }

    /** parts null keeps the current ones, or looks for them when there are none. Changed text or parts must be confirmed again. */
    public synchronized Note edit(String owner, UUID id, int revision, String title, String text, List<Note.Part> parts) throws IOException {
        Note n = current(owner, id, revision);
        if (!n.status.equals("ready")) throw new IllegalStateException("These pages are still being read. Choose Type it myself to write the text now.");
        if (text == null || text.length() > NotePages.MAX_TEXT) throw new IllegalArgumentException("The text is too long. Split it into two notes.");
        var checked = NoteParts.check(text, parts != null ? parts : !n.parts.isEmpty() ? n.parts : NoteParts.find(text));
        if (!text.equals(n.text) || !words(checked.parts()).equals(words(n.parts))) n.confirmed = false;
        if (!text.equals(n.text) && n.readBy.isEmpty()) n.readBy = "you";
        n.title = title(title, n.title); n.text = text; n.parts = checked.parts(); n.dropped = checked.dropped();
        save(n);
        return n;
    }
    private static List<String> words(List<Note.Part> parts) { return parts.stream().map(p -> p.kind + p.text).toList(); }
    public synchronized Note confirm(String owner, UUID id, int revision, boolean confirmed) throws IOException {
        Note n = current(owner, id, revision);
        if (confirmed && (!n.status.equals("ready") || n.text.isBlank())) throw new IllegalStateException("There is no text to confirm yet.");
        n.confirmed = confirmed;
        save(n);
        return n;
    }
    public synchronized Note retry(String owner, UUID id) throws IOException {
        Note n = find(owner, id);
        if (Set.of("queued", "reading").contains(n.status)) throw new IllegalStateException("These pages are already being read.");
        if (n.pages.stream().allMatch(p -> p.blank)) throw new IllegalStateException("There are no pages to read in this note.");
        if (!reader.ready()) throw new IllegalStateException(NOT_SET_UP);
        n.readerProvider = reader.provider();
        n.status = "queued"; n.message = ""; n.retryAt = null; n.attempts = 0; n.confirmed = false;
        save(n);
        schedule(n.id, Instant.now());
        return n;
    }
    public synchronized Note type(String owner, UUID id) throws IOException {
        Note n = find(owner, id);
        n.status = "ready"; n.message = n.quickReading ? QUICK : ""; n.retryAt = null;// after a failed second reading the quick one is still the text
        save(n);
        return n;
    }
    /** Removes the pages, text and key parts for good. Finished reports stay, without the attached notes. */
    public synchronized void delete(String owner, UUID id) throws IOException {
        Path folder = dir.resolve(find(owner, id).id);
        Files.delete(folder.resolve("note.json"));// first, so a half-finished delete can never show up as a note
        for (Path p : store.list(folder, "*")) Files.delete(p);
        Files.delete(folder);
        for (var s : workspace.sessions()) if (s.noteId.equals(id.toString())) workspace.updateSession(s.id, x -> { x.notes = ""; x.noteId = ""; });
    }

    /** The file the agent gets and the researcher downloads: key parts first, then the full text. */
    public static String markdown(Note n, Note.Part chosen) {
        StringBuilder b = new StringBuilder("# ").append(n.title).append("\n\n");
        if (chosen != null) b.append("**Hypothesis to test:** ").append(chosen.text).append("\n\n");
        Map<String, String> names = new LinkedHashMap<>();
        names.put("hypothesis", chosen == null ? "Hypotheses" : "Other hypotheses"); names.put("protein", "Proteins"); names.put("variant", "Variants"); names.put("sequence", "Sequences"); names.put("test", "Planned tests");
        names.forEach((kind, name) -> {
            var parts = n.parts.stream().filter(p -> p.kind.equals(kind) && (chosen == null || !p.id.equals(chosen.id))).map(p -> "- " + p.text + "\n").toList();
            if (!parts.isEmpty()) b.append("**").append(name).append("**\n\n").append(String.join("", parts)).append("\n");
        });
        String by = n.readBy.startsWith("gemini") ? "Read from handwriting and checked by the researcher." : n.readBy.equals("Word file") ? "Text taken from a Word file and checked by the researcher." : "Typed by the researcher.";
        return b.append("_").append(by).append("_\n\n---\n\n").append(n.text).append("\n").toString();
    }

    private void schedule(String id, Instant at) { worker.schedule(() -> read(id), Math.max(0, Duration.between(Instant.now(), at).toMillis()), TimeUnit.MILLISECONDS); }
    private void read(String id) {
        try {
            Note n;
            List<Note.Page> pages;
            List<byte[]> images = new ArrayList<>();
            synchronized (this) {
                n = load(id);
                if (n == null || !Set.of("queued", "waiting", "reading").contains(n.status)) return;// deleted, or the person chose to type
                if (n.status.equals("waiting") && n.retryAt != null && Instant.parse(n.retryAt).isAfter(Instant.now().plusSeconds(1))) return;// an older timer; a later one is set
                if (!reader.ready() || !reader.provider().equals(n.readerProvider)) {
                    n.status = "failed"; n.message = "The configured reader changed. Check the provider before retrying.";
                    save(n); return;
                }
                n.status = "reading"; n.message = ""; n.retryAt = null; n.attempts++;
                save(n);
                pages = n.pages.stream().filter(p -> !p.blank).toList();
                for (Note.Page p : pages) images.add(Files.readAllBytes(image(id, p.number)));
            }
            NoteReader.Reading reading = null;
            String failure = null;
            NoteReader.Later later = null;
            try { reading = reader.read(pages, images, n.attempts); }
            catch (NoteReader.Later e) { later = e; }
            catch (NoteReader.Failed e) { failure = e.getMessage(); }
            catch (RuntimeException e) { LOG.log(System.Logger.Level.WARNING, "Reading a note failed", e); failure = "The pages could not be read. Try again, or type the text yourself."; }
            synchronized (this) {
                n = load(id);
                if (n == null || !n.status.equals("reading")) return;
                if (reading != null) {
                    // What a Word file already held, kept in its own field so a second reading prepends it again. The readBy test is the fallback for notes saved before that field existed, whose typed text sits in text alone.
                    String typed = !n.typed.isBlank() ? n.typed + "\n\n" : n.readBy.isEmpty() && !n.text.isBlank() ? n.text + "\n\n" : "";
                    var checked = NoteParts.check(typed + reading.text(), reading.parts());
                    n.text = typed + reading.text(); n.parts = checked.parts(); n.dropped = checked.dropped();
                    n.readBy = reading.model(); n.reusedFrom = ""; n.status = "ready"; n.confirmed = false;
                    n.quickReading = reading.second(); n.message = n.quickReading ? QUICK : "";
                } else if (later != null && (later.limit || n.attempts < MAX_ATTEMPTS)) {
                    n.status = "waiting"; n.message = later.getMessage(); n.retryAt = later.at.toString();
                } else { n.status = "failed"; n.message = failure != null ? failure : later.getMessage() + " Try again later, or type the text yourself."; }
                save(n);
                if (n.status.equals("waiting")) schedule(id, Instant.parse(n.retryAt));
            }
        } catch (IOException | RuntimeException e) { LOG.log(System.Logger.Level.WARNING, "A note could not be updated", e); }
    }

    private Note current(String owner, UUID id, int revision) {
        Note n = find(owner, id);
        if (n.revision != revision) throw new ConcurrentModificationException("These notes were changed in another tab. Reload to see the latest text.");
        return n;
    }
    private void save(Note n) throws IOException { n.revision++; n.updated = Instant.now().toString(); store.write(dir.resolve(n.id).resolve("note.json"), n); }
    private Note load(String id) {
        Path file = dir.resolve(id).resolve("note.json");
        try { return Files.exists(file) ? store.read(file, Note.class) : null; }
        catch (IOException e) { LOG.log(System.Logger.Level.WARNING, "Cannot read " + file, e); return null; }
    }
    private List<Note> all() {
        try { return store.list(dir, "*-*").stream().map(p -> load(p.getFileName().toString())).filter(Objects::nonNull).toList(); }
        catch (IOException e) { LOG.log(System.Logger.Level.WARNING, "Cannot list notes", e); return List.of(); }
    }
    private Path image(String id, int number) { return dir.resolve(id).resolve("page-" + number + ".jpg"); }
    private static String title(String wanted, String otherwise) { return wanted == null || wanted.isBlank() ? otherwise : clip(wanted.trim(), 120); }
    private static String clip(String s, int max) { return s.substring(0, Math.min(max, s.length())); }
    private static String fingerprint(List<Map.Entry<String, byte[]>> files) {
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            for (var f : files) hash.update(MessageDigest.getInstance("SHA-256").digest(f.getValue()));
            return HexFormat.of().formatHex(hash.digest());
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
}

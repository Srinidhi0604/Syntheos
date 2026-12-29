package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** One upload of handwritten pages, saved as data/notes/<id>/note.json beside its page images. */
public class Note {
    public static class Page {
        public int number, width, height;
        public boolean blank;
    }
    /** A hypothesis, protein, variant, sequence or test, word for word as the notes have it. */
    public static class Part {
        public String id = UUID.randomUUID().toString().substring(0, 8), kind = "", text = "";
        public Part() {}
        public Part(String kind, String text) { this.kind = kind; this.text = text; }
    }
    public String id = UUID.randomUUID().toString(), owner = "", title = "";
    public List<String> files = new ArrayList<>();
    public String created = java.time.Instant.now().toString(), updated = created;
    public int revision = 1;
    /** queued, reading, waiting, ready or failed. */
    public String status = "queued", message = "", retryAt;
    /** The model that read the pages, "you", "Word file" or "". */
    public String readBy = "", reusedFrom = "";
    public List<Page> pages = new ArrayList<>();
    public String text = "";
    /** The text a Word file already held, kept so a second reading can prepend it again: the uploaded file itself is never stored. */
    public String typed = "";
    public List<Part> parts = new ArrayList<>();
    public int dropped;
    public boolean confirmed;
    /** True when a weaker model read the pages: the caveat must survive a reuse and every status reset, so it does not live in message alone. */
    public boolean quickReading;
    /** Hash of the uploaded files, so the same pages never cost a second reading. */
    // Previously queued uploads always used Gemini. Never resume them on a different service.
    public String readerProvider = "Gemini";
    public String fingerprint = "";
    public int attempts;
}

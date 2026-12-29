package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Note;
import java.io.*;
import java.util.*;
import java.util.zip.*;

/** Portable data only. No account, local paths, retries, review approval or agent sessions. */
final class NoteBundle {
    private static final ObjectMapper JSON = new ObjectMapper();
    private record Label(String kind, String text) {}
    private record Manifest(int version, String title, String text, List<Label> labels, int pages) {}
    record Copy(Note note, List<NotePages.Image> pages) {}

    static byte[] pack(Note note, List<byte[]> images) throws IOException {
        var labels = note.parts.stream().map(p -> new Label(p.kind, p.text)).toList();
        var manifest = new Manifest(1, note.title, note.text, labels, images.size());
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            byte[] json = JSON.writeValueAsBytes(manifest);
            if (json.length > 2_000_000 || json.length + images.stream().mapToLong(a -> a.length).sum() > NotePages.MAX_BYTES)
                throw new IllegalArgumentException("This package is too large. Split the note before sharing.");
            add(zip, "note.json", json);
            for (int i=0; i<images.size(); i++) add(zip, "page-" + (i+1) + ".jpg", images.get(i));
        }
        if (bytes.size() > NotePages.MAX_BYTES) throw new IllegalArgumentException("Note package exceeds 40 MB.");
        return bytes.toByteArray();
    }

    private static void add(ZipOutputStream zip, String name, byte[] data) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(data);
        zip.closeEntry();
    }

    static Copy unpack(InputStream stream) {
        // Strict sequential format. Never use a zip entry name as a filesystem path.
        try (var zip = new ZipInputStream(stream)) {
            byte[] json = next(zip, "note.json", 2_000_000);
            Manifest m = JSON.readValue(json, Manifest.class);
            if (m == null || m.version != 1 || m.pages < 0 || m.pages > NotePages.MAX_PAGES ||
                    m.title == null || m.title.isBlank() || m.title.length() > 120 ||
                    m.text == null || m.text.isBlank() || m.text.length() > NotePages.MAX_TEXT ||
                    m.labels == null || m.labels.size() > 2500) throw invalid();
            var images = new ArrayList<NotePages.Image>();
            int remaining = (int) NotePages.MAX_BYTES - json.length;
            for (int i=1; i<=m.pages; i++) {
                String name = "page-" + i + ".jpg";
                byte[] bytes = next(zip, name, remaining);
                remaining -= bytes.length;
                if (bytes.length < 3 || bytes[0] != -1 || bytes[1] != -40 || bytes[2] != -1) throw invalid();
                images.add(NotePages.read(List.of(new NotePages.Source(name, bytes))).pages().get(0));
            }
            if (zip.getNextEntry() != null) throw invalid();
            Note n = new Note();
            n.status = "ready"; n.readBy = "import"; n.title = m.title; n.text = m.text;
            var labels = new ArrayList<Note.Part>();
            for (Label label : m.labels) {
                if (label == null || !NoteParts.KINDS.contains(label.kind) || label.text == null) throw invalid();
                labels.add(new Note.Part(label.kind, label.text));
            }
            var checked = NoteParts.check(n.text, labels);
            n.parts = checked.parts(); n.dropped = checked.dropped();
            return new Copy(n, images);
        } catch (IOException | RuntimeException e) { throw invalid(); }
    }

    private static byte[] next(ZipInputStream zip, String expected, int limit) throws IOException {
        ZipEntry entry = zip.getNextEntry();
        if (entry == null || !expected.equals(entry.getName())) throw invalid();
        byte[] data = zip.readNBytes(limit+1);
        if (data.length > limit) throw invalid();
        return data;
    }
    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid or incomplete Syntheos note. Choose the original exported ZIP (up to 40 MB).");
    }
}

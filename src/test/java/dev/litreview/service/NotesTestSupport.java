package dev.litreview.service;

import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;

/** Builds the notes collaborators on a temp directory for tests outside this package, because their test constructors are package-private. */
public final class NotesTestSupport {
    private NotesTestSupport() {}
    public static WorkspaceService workspace(Path dir) { return new WorkspaceService(null, null, new LibraryEvents(), dir.resolve("workspace.json")); }
    /** A reader that is set up but never asked: the notes in these tests are typed, not read from pages. */
    public static NotesService notes(WorkspaceService workspace, Path dir) {
        return new NotesService(workspace, dir.resolve("notes"), new NoteReader(dir.resolve("allowance.json"), URI.create("http://127.0.0.1:1/"), "key", Instant::now));
    }
}

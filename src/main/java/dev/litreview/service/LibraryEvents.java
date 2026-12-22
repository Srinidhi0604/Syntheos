package dev.litreview.service;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Service
public class LibraryEvents {
    private final CopyOnWriteArrayList<SseEmitter> listeners = new CopyOnWriteArrayList<>();
    // One thread does the socket writes, so a stalled browser tab can never block a caller holding the workspace lock.
    private final ExecutorService sender = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(r, "library-events"); t.setDaemon(true); return t; });

    public SseEmitter subscribe() {
        SseEmitter emitter = new SseEmitter(30 * 60 * 1000L);
        listeners.add(emitter);
        emitter.onCompletion(() -> listeners.remove(emitter));
        emitter.onTimeout(() -> listeners.remove(emitter));
        try { emitter.send(SseEmitter.event().name("changed").data("ready")); }
        catch (Exception ex) { drop(emitter, ex); }
        return emitter;
    }

    /** Tells every open page the library changed. Returns at once; the writes happen on the sender thread. */
    public void changed() {
        if (listeners.isEmpty()) return;
        sender.execute(() -> {
            for (SseEmitter emitter : listeners) {
                try { emitter.send(SseEmitter.event().name("changed").data("updated")); }
                catch (Exception ex) { drop(emitter, ex); }
            }
        });
    }

    /** Forget an emitter and release its request instead of leaving the container to hold it until the timeout. */
    private void drop(SseEmitter emitter, Exception cause) {
        listeners.remove(emitter);
        try { emitter.completeWithError(cause); } catch (Exception ignored) { }
    }
}

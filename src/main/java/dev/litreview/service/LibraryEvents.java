package dev.litreview.service;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.concurrent.CopyOnWriteArrayList;

@Service
public class LibraryEvents {
    private final CopyOnWriteArrayList<SseEmitter> listeners = new CopyOnWriteArrayList<>();

    public SseEmitter subscribe() {
        SseEmitter emitter = new SseEmitter(30 * 60 * 1000L);
        listeners.add(emitter);
        emitter.onCompletion(() -> listeners.remove(emitter));
        emitter.onTimeout(() -> listeners.remove(emitter));
        try { emitter.send(SseEmitter.event().name("changed").data("ready")); }
        catch (Exception ex) { listeners.remove(emitter); }
        return emitter;
    }

    public void changed() {
        for (SseEmitter emitter : listeners) {
            try { emitter.send(SseEmitter.event().name("changed").data("updated")); }
            catch (Exception ex) { listeners.remove(emitter); }
        }
    }
}

package dev.litreview.research;

import dev.litreview.service.AiProvider;
import java.util.Map;

/** The chat model seam. The live adapter uses the configured provider; checks pass a fake. A run carries its own Model, so which provider it uses never depends on which thread it is on. */
@FunctionalInterface
public interface Model {
    /** Returns the assistant text. schema is null for free text. */
    String chat(String system, String user, String schemaName, Map<String, Object> schema, int maxTokens) throws AiProvider.AiException;

    /** The provider this model sends to, for the few callers that need more than chat(): per-paper extraction and the report prompt's detail. */
    default AiProvider.Config provider() { return AiProvider.resolve(); }

    /** The model a run from handwritten notes must use. A fake answers for itself; the live one switches to Agnes. */
    default Model forNotes() { return this; }

    static Model live() {
        return new Model() {
            @Override public String chat(String system, String user, String schemaName, Map<String, Object> schema, int maxTokens) throws AiProvider.AiException {
                return AiProvider.chat(AiProvider.resolve(), system, user, schemaName, schema, maxTokens);
            }
            @Override public Model forNotes() { return using(AiProvider.notesAgnes()); }
        };
    }

    /** Every call goes to c, whatever the app is set to use. */
    static Model using(AiProvider.Config c) {
        return new Model() {
            @Override public String chat(String system, String user, String schemaName, Map<String, Object> schema, int maxTokens) throws AiProvider.AiException {
                return AiProvider.chat(c, system, user, schemaName, schema, maxTokens);
            }
            @Override public AiProvider.Config provider() { return c; }
        };
    }
}

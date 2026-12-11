package dev.litreview.research;

import dev.litreview.service.AiProvider;
import java.util.Map;

/** The chat model seam. The live adapter uses the configured provider; checks pass a fake. */
@FunctionalInterface
public interface Model {
    /** Returns the assistant text. schema is null for free text. */
    String chat(String system, String user, String schemaName, Map<String, Object> schema, int maxTokens) throws AiProvider.AiException;

    static Model live() {
        return (system, user, schemaName, schema, maxTokens) -> AiProvider.chat(AiProvider.resolve(), system, user, schemaName, schema, maxTokens);
    }
}

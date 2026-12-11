package dev.litreview.research;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Strict JSON schema shorthand for model answers. */
final class Json {
    static final Map<String, Object> STRING = Map.of("type", "string");
    private Json() {}

    static Map<String, Object> array(Map<String, Object> items) { return Map.of("type", "array", "items", items); }

    /** Object with name, schema pairs; every property is required. */
    static Map<String, Object> object(Object... pairs) {
        Map<String, Object> properties = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) properties.put((String) pairs[i], pairs[i + 1]);
        return Map.of("type", "object", "properties", properties, "required", List.copyOf(properties.keySet()), "additionalProperties", false);
    }
}

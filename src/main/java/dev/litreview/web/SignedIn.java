package dev.litreview.web;

import dev.litreview.model.WorkspaceState.AgentSession;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** The email the gateway signed in. platform/auth.mjs sets the header and removes any copy a browser sends. */
final class SignedIn {
    private SignedIn() {}
    static String email(HttpServletRequest request) {
        String value = request.getHeader("X-Syntheos-User");
        try { return value == null ? "" : URLDecoder.decode(value, StandardCharsets.UTF_8).trim().toLowerCase(Locale.ROOT); }
        catch (IllegalArgumentException malformed) { return ""; }
    }
    /** Runs started from notes are private to their owner. Every other run is shared, as before. */
    static boolean maySee(AgentSession s, HttpServletRequest request) { return s.owner.isBlank() || s.owner.equals(email(request)); }
}

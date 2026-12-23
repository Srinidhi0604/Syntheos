package dev.litreview.web;

import java.util.Locale;

/** A URL fit to put in an href. A prefix allowlist, not a denylist of javascript: (denylists lose to java\tscript:, data: and control characters). */
public final class SafeUrl {
    private SafeUrl(){}
    /** The trimmed URL, or "" when the value is not an http(s) link. Keep in step with Shell.webLink in shell.js. */
    public static String webLink(String raw){
        if(raw==null)return "";
        String s=raw.strip(),lower=s.toLowerCase(Locale.ROOT);
        return lower.startsWith("http://")||lower.startsWith("https://")?s:"";
    }
}

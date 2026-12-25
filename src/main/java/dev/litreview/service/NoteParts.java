package dev.litreview.service;

import dev.litreview.model.Note.Part;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Keeps the key parts of a note honest: each one must be in the text word for word. Uses no AI. */
final class NoteParts {
    static final List<String> KINDS = List.of("hypothesis", "protein", "variant", "sequence", "test");
    static final String UNCLEAR = "[unclear]";
    /** The most parts of one kind looked for in a text. */
    static final int MOST = 500;
    record Checked(List<Part> parts, int dropped) {}
    private static final Pattern HYPOTHESIS = labelled("hypothes[ei]s(?:\\s*\\d+)?|H\\d"), TEST = labelled("(?:planned\\s+)?(?:tests?|experiments?)");
    private static final Pattern SEQUENCE = Pattern.compile("(?<![A-Za-z])[" + VariantNotation.AMINO + "]{20,}(?![A-Za-z])");
    private NoteParts() {}

    private static Pattern labelled(String label) {
        return Pattern.compile("(?ims)^[\\h#>*-]*(?:" + label + ")\\**\\s*(?:[:.)\\-]+\\**|\\R)\\s*(?:[-*]\\s+)?(.+?)(?=\\R\\s*\\R|\\R\\s*[-#*>]|\\z)");
    }
    static String normal(String s) {
        return (s == null ? "" : s).replace('\u2019', '\'').replace('\u2018', '\'').replace('\u201c', '"').replace('\u201d', '"')
                .replaceAll("(?m)^\\h*(?:#+|>|[-*])\\s+", "").replaceAll("[*`]", "").replaceAll("\\s+", " ").trim();
    }
    /** Whole words only: "p53" is not in "p533". */
    static boolean inText(String part, String text) { return inNormal(part, normal(text)); }
    private static boolean inNormal(String part, String normalText) {
        String p = normal(part);
        return !p.isEmpty() && Pattern.compile("(?<![\\p{L}\\p{N}])" + Pattern.quote(p) + "(?![\\p{L}\\p{N}])").matcher(normalText).find();
    }

    /** Drops every part that is not in the text. A hypothesis or test that was only reworded follows the text instead. */
    static Checked check(String text, List<Part> parts) {
        List<Part> kept = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        int dropped = 0;
        String normalText = normal(text);
        for (Part p : parts) {
            if (p == null || p.text == null || p.text.isBlank() || !KINDS.contains(p.kind)) continue;
            Part k = new Part(p.kind, p.text.trim());
            if (p.id != null && p.id.matches("[0-9a-f]{8}")) k.id = p.id;
            boolean sentence = k.kind.equals("hypothesis") || k.kind.equals("test");
            if (!inNormal(k.text, normalText)) k.text = sentence ? closest(k.text, text) : "";
            if (k.text.isEmpty() || (!sentence && k.text.contains(UNCLEAR))) { dropped++; continue; }
            if (seen.add(k.kind + "\n" + normal(k.text))) kept.add(k);
        }
        return new Checked(kept, dropped);
    }
    /** The sentence of the text that shares most of its words with the old wording, or "". */
    private static String closest(String old, String text) {
        Set<String> words = words(old);
        String best = "";
        double score = 0.6;
        for (String block : text.split("\\R\\s*\\R|\\R(?=\\s*(?:[-*#>]|\\d+[.)])\\s)"))
            for (String sentence : block.split("(?<=[.!?])\\s+")) {
                String candidate = normal(sentence).replaceFirst("(?i)^(?:hypothes[ei]s(?:\\s*\\d+)?|H\\d|(?:planned\\s+)?(?:tests?|experiments?))\\s*[:.)-]+\\s*", "");
                Set<String> theirs = words(candidate), both = new HashSet<>(words);
                both.retainAll(theirs);
                double s = both.size() / (double) Math.max(1, Math.max(words.size(), theirs.size()));
                if (s >= score && inText(candidate, text)) { best = candidate; score = s; }
            }
        return best;
    }
    private static Set<String> words(String s) { return new HashSet<>(Arrays.asList(normal(s).toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+"))); }

    /** What can be found without a model, for notes that were typed or came from a Word file. */
    static List<Part> find(String text) {
        List<Part> out = new ArrayList<>();
        for (Matcher m = HYPOTHESIS.matcher(text); out.size() < MOST && m.find();) out.add(new Part("hypothesis", normal(m.group(1))));
        for (var mention : VariantNotation.scan(text).stream().limit(MOST).toList()) out.add(new Part("variant", mention.written()));
        int sequences = 0, tests = 0;
        for (Matcher m = SEQUENCE.matcher(text); sequences++ < MOST && m.find();) out.add(new Part("sequence", m.group()));
        for (Matcher m = TEST.matcher(text); tests++ < MOST && m.find();) out.add(new Part("test", normal(m.group(1))));
        return check(text, out).parts();
    }
}

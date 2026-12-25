package dev.litreview.service;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.ZipInputStream;
import javax.imageio.*;
import javax.imageio.stream.ImageInputStream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.w3c.dom.*;

/** Turns uploaded photos, PDFs and Word files into upright JPEG pages. Throws IllegalArgumentException with a message for the researcher. */
final class NotePages {
    static final int MAX_PAGES = 20;
    static final long MAX_BYTES = 40L << 20;
    /** The most text one note holds. */
    static final int MAX_TEXT = 200_000;
    private static final int SIDE = 2000, MAX_SIDE = 20000, MAX_XML = 10 << 20;
    private static final String MARKUP_COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
    record Source(String name, byte[] bytes) {}
    record Image(byte[] jpeg, int width, int height, boolean blank) {}
    /** typed is the text a Word file already holds, which needs no reading. */
    record Upload(List<Image> pages, String typed) {}
    private NotePages() {}

    static Upload read(List<Source> files) {
        if (files.isEmpty()) throw bad("Choose at least one page to upload.");
        if (files.stream().mapToLong(f -> f.bytes().length).sum() > MAX_BYTES) throw bad("These files are over 40 MB together. Upload fewer pages, or smaller photos.");
        List<Image> pages = new ArrayList<>();
        StringBuilder typed = new StringBuilder();
        for (Source f : files) {
            byte[] b = f.bytes();
            try {
                if (starts(b, 0xFF, 0xD8, 0xFF) || starts(b, 0x89, 'P', 'N', 'G')) add(pages, photo(b));
                else if (new String(b, 0, Math.min(1024, b.length), StandardCharsets.ISO_8859_1).contains("%PDF-")) pdf(b, pages);
                else if (starts(b, 'P', 'K', 3, 4)) word(b, pages, typed);
                else if (starts(b, 0xD0, 0xCF, 0x11, 0xE0)) throw bad(f.name() + " is an older Word file. Save it as .docx or PDF, then upload that.");
                else if (b.length > 12 && ascii(b, 4, 4).equals("ftyp")) throw bad(f.name() + " is a HEIC photo, which cannot be read here. Save it as JPG first. On an iPhone, Settings > Camera > Formats > Most Compatible makes new photos JPG.");
                else throw bad(f.name() + " is not a JPG, PNG, PDF or Word (.docx) file.");
            } catch (InvalidPasswordException e) {
                throw bad(f.name() + " is locked with a password. Save a copy without one, then upload that.");
            } catch (IOException | org.xml.sax.SAXException | javax.xml.parsers.ParserConfigurationException e) {
                throw bad(f.name() + " could not be opened. It may be damaged. Try saving it again as JPG or PDF.");
            }
        }
        if (pages.isEmpty() && typed.toString().isBlank()) throw bad("No pages or text were found in this file.");
        return new Upload(pages, typed.toString().trim());
    }
    private static IllegalArgumentException bad(String message) { return new IllegalArgumentException(message); }
    private static void add(List<Image> pages, BufferedImage image) throws IOException {
        if (pages.size() >= MAX_PAGES) throw bad("That is more than " + MAX_PAGES + " pages. Split them into two notes.");
        pages.add(page(image));
    }

    private static void pdf(byte[] bytes, List<Image> pages) throws IOException {
        try (PDDocument doc = Loader.loadPDF(bytes)) {
            if (pages.size() + doc.getNumberOfPages() > MAX_PAGES) throw bad("That is more than " + MAX_PAGES + " pages. Split them into two notes.");
            PDFRenderer renderer = new PDFRenderer(doc);
            for (int i = 0; i < doc.getNumberOfPages(); i++) {
                var box = doc.getPage(i).getCropBox();
                add(pages, renderer.renderImage(i, SIDE / Math.max(1f, Math.max(box.getWidth(), box.getHeight())), ImageType.RGB));
            }
        }
    }

    /** Typed paragraphs, and each embedded picture as a page, in reading order. */
    private static void word(byte[] bytes, List<Image> pages, StringBuilder typed) throws IOException, org.xml.sax.SAXException, javax.xml.parsers.ParserConfigurationException {
        Map<String, byte[]> parts = new HashMap<>();
        long total = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (var e = zip.getNextEntry(); e != null; e = zip.getNextEntry()) {
                if (!e.getName().matches("word/(?:document\\.xml|_rels/document\\.xml\\.rels|media/.+)")) {
                    if ((total += zip.skip(MAX_BYTES * 2 - total + 1)) > MAX_BYTES * 2) throw bad("This Word file is too large once opened. Upload fewer pages.");
                    continue;
                }
                byte[] part = zip.readNBytes((int) (MAX_BYTES * 2 - total + 1));
                if ((total += part.length) > MAX_BYTES * 2 || !e.getName().startsWith("word/media/") && part.length > MAX_XML) throw bad("This Word file is too large once opened. Upload fewer pages.");
                parts.put(e.getName(), part);
            }
        }
        if (!parts.containsKey("word/document.xml")) throw bad("This is not a Word (.docx) file. Upload JPG, PNG, PDF or .docx.");
        Map<String, String> targets = new HashMap<>();
        if (parts.containsKey("word/_rels/document.xml.rels")) {
            NodeList rels = xml(parts.get("word/_rels/document.xml.rels")).getElementsByTagNameNS("*", "Relationship");
            for (int i = 0; i < rels.getLength(); i++) targets.put(((Element) rels.item(i)).getAttribute("Id"), ((Element) rels.item(i)).getAttribute("Target"));
        }
        Document body = xml(parts.get("word/document.xml"));
        // Word stores a text box or shape twice, as an mc:Choice and an mc:Fallback of the same content. Reading both puts its text in the note twice and its picture on two pages.
        NodeList second = body.getElementsByTagNameNS(MARKUP_COMPATIBILITY, "Fallback");
        List<Node> copies = new ArrayList<>();
        for (int i = 0; i < second.getLength(); i++) copies.add(second.item(i));
        for (Node copy : copies) copy.getParentNode().removeChild(copy);
        NodeList all = body.getElementsByTagNameNS("*", "*");
        for (int i = 0; i < all.getLength(); i++) {
            Element e = (Element) all.item(i);
            if (typed.length() > MAX_TEXT) throw bad("This Word file's text is too long. Split it into two notes.");
            switch (e.getLocalName()) {
                case "p" -> { if (!typed.isEmpty() && typed.lastIndexOf("\n\n") != typed.length() - 2) typed.append("\n\n"); }
                case "t" -> typed.append(e.getTextContent());
                case "tab" -> typed.append(' ');
                case "br" -> typed.append('\n');
                case "blip", "imagedata" -> {
                    String id = "";
                    for (int a = 0; a < e.getAttributes().getLength(); a++) if (Set.of("embed", "id").contains(String.valueOf(e.getAttributes().item(a).getLocalName())) && e.getAttributes().item(a).getPrefix() != null) id = e.getAttributes().item(a).getNodeValue();
                    String name = "word/" + targets.getOrDefault(id, "");
                    byte[] picture = parts.get(name);
                    if (picture == null || !(starts(picture, 0xFF, 0xD8, 0xFF) || starts(picture, 0x89, 'P', 'N', 'G'))) continue;
                    BufferedImage image = photo(picture);
                    if (Math.max(image.getWidth(), image.getHeight()) >= 300) add(pages, image);
                    else parts.remove(name);// a logo or icon: skipped, and not decoded again each time it is used
                }
                default -> {}
            }
        }
    }
    private static Document xml(byte[] bytes) throws IOException, org.xml.sax.SAXException, javax.xml.parsers.ParserConfigurationException {
        var factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setAttribute("http://www.oracle.com/xml/jaxp/properties/maxElementDepth", "1000");// getTextContent recurses
        return factory.newDocumentBuilder().parse(new ByteArrayInputStream(bytes));
    }

    /** Decodes at about the size needed, so a 48-megapixel photo does not fill the memory, and turns it upright. */
    private static BufferedImage photo(byte[] bytes) throws IOException {
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) throw new IOException("no reader");
            ImageReader reader = readers.next();
            try {
                reader.setInput(in, true, true);
                int longest = Math.max(reader.getWidth(0), reader.getHeight(0));
                if (longest > MAX_SIDE) throw bad("This picture is over " + MAX_SIDE + " pixels long. Save a smaller copy, then upload that.");
                ImageReadParam param = reader.getDefaultReadParam();
                int step = Math.max(1, longest / (SIDE * 3 / 2));
                param.setSourceSubsampling(step, step, 0, 0);
                return upright(reader.read(0, param), orientation(bytes));
            } finally { reader.dispose(); }
        }
    }
    /** The EXIF orientation phones write instead of turning the pixels: 1 when there is none. */
    static int orientation(byte[] b) {
        try {
            ByteBuffer data = ByteBuffer.wrap(b);
            for (int i = 2; (b[i] & 255) == 0xFF && (b[i + 1] & 255) != 0xDA; i += 2 + (data.getShort(i + 2) & 0xFFFF)) {
                if ((b[i + 1] & 255) != 0xE1 || !ascii(b, i + 4, 4).equals("Exif")) continue;
                int tiff = i + 10;
                data.order(b[tiff] == 'I' ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
                int ifd = tiff + data.getInt(tiff + 4), entries = data.getShort(ifd) & 0xFFFF;
                for (int k = 0; k < entries; k++) if ((data.getShort(ifd + 2 + 12 * k) & 0xFFFF) == 0x0112) return data.getShort(ifd + 10 + 12 * k);
                return 1;
            }
        } catch (IndexOutOfBoundsException noExif) { /* a cut-off header: use the pixels as they are */ }
        return 1;
    }
    private static BufferedImage upright(BufferedImage in, int orientation) {
        int w = in.getWidth(), h = in.getHeight();
        boolean side = orientation == 6 || orientation == 8;
        BufferedImage out = new BufferedImage(side ? h : w, side ? w : h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        if (orientation == 6) { g.translate(h, 0); g.transform(java.awt.geom.AffineTransform.getQuadrantRotateInstance(1)); }
        else if (orientation == 8) { g.translate(0, w); g.transform(java.awt.geom.AffineTransform.getQuadrantRotateInstance(3)); }
        else if (orientation == 3) { g.translate(w, h); g.transform(java.awt.geom.AffineTransform.getQuadrantRotateInstance(2)); }
        g.drawImage(in, 0, 0, Color.WHITE, null);
        g.dispose();
        return out;
    }

    private static Image page(BufferedImage in) throws IOException {
        double scale = Math.min(1, SIDE / (double) Math.max(in.getWidth(), in.getHeight()));
        BufferedImage out = in;
        if (scale < 1 || in.getType() != BufferedImage.TYPE_INT_RGB) {
            out = new BufferedImage(Math.max(1, (int) Math.round(in.getWidth() * scale)), Math.max(1, (int) Math.round(in.getHeight() * scale)), BufferedImage.TYPE_INT_RGB);
            Graphics2D g = out.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.drawImage(in, 0, 0, out.getWidth(), out.getHeight(), Color.WHITE, null);
            g.dispose();
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var stream = ImageIO.createImageOutputStream(bytes)) {
            writer.setOutput(stream);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(0.85f);
            writer.write(null, new IIOImage(out, null, null), param);
        } finally { writer.dispose(); }
        return new Image(bytes.toByteArray(), out.getWidth(), out.getHeight(), blank(out));
    }
    /** True only for an evenly coloured page. Photographed paper has shadows, so it is never skipped by mistake. */
    static boolean blank(BufferedImage image) {
        int[] tones = new int[256];
        int samples = 0;
        for (int y = 0; y < image.getHeight(); y += 2) for (int x = 0; x < image.getWidth(); x += 2, samples++) {
            int rgb = image.getRGB(x, y);
            tones[((rgb >> 16 & 255) * 3 + (rgb >> 8 & 255) * 6 + (rgb & 255)) / 10]++;
        }
        int spare = samples / 10000, low = 0, high = 255;// a few specks of dust do not make a page
        for (int left = spare; low < 255 && (left -= tones[low]) >= 0;) low++;
        for (int left = spare; high > 0 && (left -= tones[high]) >= 0;) high--;
        return high - low < 12;
    }
    private static String ascii(byte[] b, int from, int length) { return new String(b, from, length, StandardCharsets.ISO_8859_1); }
    private static boolean starts(byte[] b, int... head) {
        if (b.length < head.length) return false;
        for (int i = 0; i < head.length; i++) if ((b[i] & 255) != head[i]) return false;
        return true;
    }
}

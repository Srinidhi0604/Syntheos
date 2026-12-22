package dev.litreview.web;

/** CSV fields for spreadsheets. */
public final class Csv {
    private Csv(){}
    /** One CSV field: quoted for parsers, and defused for spreadsheets that evaluate formulas.
     *  A value starting = + - @ tab or CR gets a leading apostrophe. That apostrophe is deliberate (Excel and Sheets read it as "text"); do not "fix" it.
     *  Order matters: strip newlines first, so a value starting "\n=" is still caught, and prefix before doubling quotes. */
    public static String field(String value){
        String s=java.util.Objects.toString(value,"").replaceAll("[\\r\\n]+"," ");
        if(!s.isEmpty()&&"=+-@\t".indexOf(s.charAt(0))>=0)s="'"+s;
        return "\""+s.replace("\"","\"\"")+"\"";
    }
}

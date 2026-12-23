package dev.litreview.service;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.function.Consumer;

/** Whether the server may fetch a URL that came from third-party data. A denylist of destinations, not an allowlist of publishers. */
public final class OutboundUrls {
    private static final System.Logger LOG=System.getLogger(OutboundUrls.class.getName());
    static final int MAX_REDIRECTS=5;
    private OutboundUrls(){}

    /** Throws IllegalArgumentException naming the reason when raw must not be fetched. */
    public static URL checked(String raw)throws IllegalArgumentException{return checked(raw,true);}

    /** resolve=false skips DNS for host names (IP literals are always checked); used by tests so they need no network. */
    static URL checked(String raw,boolean resolve)throws IllegalArgumentException{
        URL url;
        try{URI uri=new URI(raw==null?"":raw.trim());String scheme=uri.getScheme();
            if(scheme==null)throw new IllegalArgumentException("not an absolute URL");
            if(!scheme.equalsIgnoreCase("https")&&!scheme.equalsIgnoreCase("http"))throw new IllegalArgumentException("scheme "+scheme+" is not allowed");
            url=uri.toURL();
        }catch(IllegalArgumentException e){throw e;}
        catch(Exception e){throw new IllegalArgumentException("not a valid URL");}
        String host=url.getHost();
        if(host==null||host.isBlank())throw new IllegalArgumentException("URL has no host");
        String name=host.toLowerCase(Locale.ROOT);
        if(name.endsWith("."))name=name.substring(0,name.length()-1);
        if(name.equals("localhost")||name.endsWith(".localhost")||name.endsWith(".local"))throw new IllegalArgumentException("host "+host+" is a local name");
        boolean literal=name.startsWith("[")||name.matches("[0-9.]+")||name.matches("(?i)0x[0-9a-f]+");
        if(!literal&&!resolve)return url;
        try{
            // Residual TOCTOU: HttpURLConnection resolves the name again when it connects. Accepted for a local single-user app; pin the address if this ever faces the internet.
            for(InetAddress a:InetAddress.getAllByName(name.startsWith("[")?name.substring(1,name.length()-1):name))
                if(internal(a))throw new IllegalArgumentException("host "+host+" is a private, loopback or link-local address");
        }catch(UnknownHostException e){if(literal)throw new IllegalArgumentException("host "+host+" is not a valid address");}
        return url;
    }
    /** False rather than throwing, for filter() call sites. Logs the host only: the full URL may carry a token. */
    public static boolean allowed(String raw){
        try{checked(raw);return true;}
        catch(IllegalArgumentException e){LOG.log(System.Logger.Level.WARNING,"Skipped outbound URL: "+e.getMessage());return false;}
    }
    private static boolean internal(InetAddress a){
        if(a.isLoopbackAddress()||a.isSiteLocalAddress()||a.isLinkLocalAddress()||a.isAnyLocalAddress()||a.isMulticastAddress())return true;
        byte[] b=a.getAddress();
        return b.length==16&&(b[0]&0xFE)==0xFC;// IPv6 unique-local fc00::/7
    }

    /** Opens raw and follows redirects by hand (at most MAX_REDIRECTS), checking every hop. Returns the connection of the final response; caller disconnects. */
    static HttpURLConnection open(String raw,Consumer<HttpURLConnection> setup)throws IOException{
        URL url=checked(raw);
        for(int hop=0;;hop++){
            HttpURLConnection c=(HttpURLConnection)url.openConnection();c.setInstanceFollowRedirects(false);setup.accept(c);
            int code=c.getResponseCode();
            if(code<300||code>=400||code==304)return c;
            String location=c.getHeaderField("Location");c.disconnect();
            if(location==null||hop>=MAX_REDIRECTS)throw new IOException("too many redirects or no Location from "+url.getHost());
            try{url=checked(url.toURI().resolve(location).toString());}
            catch(IllegalArgumentException|java.net.URISyntaxException e){throw new IOException("redirect from "+url.getHost()+" refused: "+e.getMessage());}
        }
    }
}

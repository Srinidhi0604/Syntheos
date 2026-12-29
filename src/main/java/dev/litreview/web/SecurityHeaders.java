package dev.litreview.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Content-Security-Policy and friends on every response. No 'unsafe-inline' for scripts: move inline code into a file rather than widening this. */
@Component
public class SecurityHeaders extends OncePerRequestFilter {
    private static final com.fasterxml.jackson.databind.ObjectMapper MAPPER=new com.fasterxml.jackson.databind.ObjectMapper();
    private final String csp,cspWithEval;
    /** Names this server answers to, without ports. localhost and the loopback addresses are always ours, core is the Compose service name, and a deployment under another name lists it in SYNTHEOS_ALLOWED_HOSTS. */
    private final Set<String> hosts=new HashSet<>(Set.of("localhost","127.0.0.1","[::1]","core"));
    public SecurityHeaders(){this(System.getenv("SYNTHEOS_BENCHMARK_API"),System.getenv("SYNTHEOS_ALLOWED_HOSTS"));}
    SecurityHeaders(String api,String allowedHosts){
        if(allowedHosts!=null)Arrays.stream(allowedHosts.split(",")).map(SecurityHeaders::hostName).filter(h->!h.isEmpty()).forEach(hosts::add);
        String extra=api==null||api.isBlank()||api.trim().equals("/")?"":" "+api.trim().replaceAll("[;,\\s]+"," ");
        csp="default-src 'self'; media-src 'self' https://platform-outputs.agnes-ai.space; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; connect-src 'self' http://localhost:8000 http://127.0.0.1:8000"+extra+"; object-src 'none'; base-uri 'self'; form-action 'self'";
        // Vega compiles its chart expressions with new Function(), which a CSP without 'unsafe-eval' blocks (found by walking /app/reports). Granted only to the pages that draw charts.
        cspWithEval=csp.replace("script-src 'self'","script-src 'self' 'unsafe-eval'");
    }
    private static boolean drawsCharts(String path){return path.startsWith("/app/agent")||path.startsWith("/app/reports")||path.startsWith("/app/reviews");}
    private static String hostName(String host){return host==null?"":host.trim().toLowerCase(Locale.ROOT).replaceFirst(":\\d+$","");}
    /** Why a browser write must be refused, or null. Forms and multipart posts carry no token, so the browser's own
     *  Origin is what separates a write from another site; a request with no Origin (curl, a tool, the gateway's own proxying) is left alone.
     *  Origin and Host both come from the page, so agreeing proves nothing about a page whose DNS name was re-pointed here: Host must also be a name this server answers to.
     *  The gateway repeats this check for the Compose runtime. */
    String refusedWrite(HttpServletRequest req){
        String origin=req.getHeader("Origin"),host=req.getHeader("Host");
        if(origin==null||java.util.List.of("GET","HEAD","OPTIONS").contains(req.getMethod()))return null;
        try{if(!java.util.Objects.equals(java.net.URI.create(origin).getAuthority(),host))return "Cross-site request blocked";}
        catch(IllegalArgumentException malformed){return "Cross-site request blocked";}
        return hosts.contains(hostName(host))?null:"Cross-site request blocked: this server does not answer to the host \""+host+"\". Add it to SYNTHEOS_ALLOWED_HOSTS if it is yours.";
    }
    @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain)throws ServletException,IOException{
        String path=req.getRequestURI();
        String policy=drawsCharts(path)?cspWithEval:csp;
        String refused=refusedWrite(req);
        if(refused!=null){res.setHeader("Content-Security-Policy",policy);res.setStatus(HttpServletResponse.SC_FORBIDDEN);res.setContentType("application/json");res.getWriter().write(MAPPER.writeValueAsString(java.util.Map.of("message",refused)));return;}
        if("/structure-viewer.html".equals(path)){
            // iCn3D's bundled jQuery uses dynamic script evaluation for its script transport.
            // Keep that permission inside the isolated viewer document only.
            policy=policy.replace("script-src 'self'","script-src 'self' 'unsafe-eval'")
                         .replace("connect-src 'self'","connect-src 'self' blob: data:");
        }
        res.setHeader("Content-Security-Policy",policy);
        res.setHeader("X-Content-Type-Options","nosniff");
        // Not "no-referrer": with that, browsers send "Origin: null" on this app's own forms and crossSiteWrite refuses them.
        res.setHeader("Referrer-Policy","same-origin");
        chain.doFilter(req,res);
    }
}

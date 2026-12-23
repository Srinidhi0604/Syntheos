package dev.litreview.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;

/** Content-Security-Policy and friends on every response. No 'unsafe-inline' for scripts: move inline code into a file rather than widening this. */
@Component
public class SecurityHeaders extends OncePerRequestFilter {
    private final String csp,cspWithEval;
    public SecurityHeaders(){
        String api=System.getenv("SYNTHEOS_BENCHMARK_API");
        String extra=api==null||api.isBlank()||api.trim().equals("/")?"":" "+api.trim().replaceAll("[;,\\s]+"," ");
        csp="default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; connect-src 'self' http://localhost:8000 http://127.0.0.1:8000"+extra+"; object-src 'none'; base-uri 'self'; form-action 'self'";
        // Vega compiles its chart expressions with new Function(), which a CSP without 'unsafe-eval' blocks (found by walking /app/reports). Granted only to the pages that draw charts.
        cspWithEval=csp.replace("script-src 'self'","script-src 'self' 'unsafe-eval'");
    }
    private static boolean drawsCharts(String path){return path.startsWith("/app/agent")||path.startsWith("/app/reports")||path.startsWith("/app/reviews")||path.startsWith("/app/pharma");}
    @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain)throws ServletException,IOException{
        String policy=drawsCharts(req.getRequestURI())?cspWithEval:csp;
        if("/structure-viewer.html".equals(req.getRequestURI()))policy=policy.replace("connect-src 'self'","connect-src 'self' blob:");
        res.setHeader("Content-Security-Policy",policy);
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("Referrer-Policy","no-referrer");
        chain.doFilter(req,res);
    }
}

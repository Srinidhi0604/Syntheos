package dev.litreview.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** The hosted showcase serves marketing pages and bundled assets. Workspace routes need the local gateway. */
@Component
@Profile("showcase")
public class ShowcaseFilter extends OncePerRequestFilter {
    private static final Set<String> PAGES = Set.of("/", "/welcome", "/compare", "/pricing", "/customer-stories",
            "/resources", "/ai-for-pharma", "/blog.html", "/team.html", "/privacy.html", "/terms.html",
            "/data/structures.json", "/data/chance-line.json");
    private static final Pattern MARKETING_ROUTE = Pattern.compile("/(?:solutions|industries)/[a-z-]+");
    private static final Pattern ASSET = Pattern.compile(
            "/(?:(?:fonts|guide-screenshots|vendor)/)?(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+(?:\\.[a-zA-Z0-9_-]+)*\\.(?:css|js|svg|png|webp|jpg|ico|woff2)");
    private static final Pattern WORKSPACE_ROUTE = Pattern.compile(
            "/(?:app(?:/.*)?|workspace|login|search|routines|reports|reviews)");

    private static boolean isBundledAsset(String path) {
        return ASSET.matcher(path).matches() && new ClassPathResource("static" + path).exists();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (!Set.of("GET", "HEAD").contains(request.getMethod())) {
            response.setStatus(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
            response.setHeader("Allow", "GET, HEAD");
            return;
        }
        String path = request.getRequestURI();
        if (PAGES.contains(path) || MARKETING_ROUTE.matcher(path).matches() || isBundledAsset(path)) {
            chain.doFilter(request, response);
            return;
        }
        if (WORKSPACE_ROUTE.matcher(path).matches()) {
            response.sendRedirect("/#showcase");
            return;
        }
        response.setStatus(HttpServletResponse.SC_NOT_FOUND);
    }
}

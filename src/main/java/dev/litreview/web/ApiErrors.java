package dev.litreview.web;

import java.io.IOException;
import java.util.Map;
import java.util.NoSuchElementException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;
import jakarta.servlet.http.HttpServletRequest;

/** JSON error bodies for the workspace APIs, so the page can show why an action failed.
 *  Spring's default body carries no message, which left every failure as "Request failed (400)" on screen.
 *  Pages read data.message (Shell.request). Only /api/ paths answer in JSON: a page request keeps the normal
 *  error page, and an unmapped exception keeps its 500 without exposing its message. */
@RestControllerAdvice(assignableTypes={AgentWorkspaceController.class,LibraryController.class,CorpusController.class,ProteinProjectController.class,NotesController.class})
class ApiErrors {
    private static ResponseEntity<Map<String,String>> reply(int status,String message){
        return ResponseEntity.status(status).body(Map.of("message",message));
    }
    /** Rethrows for a page request, where an HTML error page belongs. */
    private static void apiOnly(HttpServletRequest request,Exception e)throws Exception{
        if(!request.getRequestURI().startsWith("/api/"))throw e;
    }
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Map<String,String>> status(ResponseStatusException e,HttpServletRequest request)throws Exception{
        apiOnly(request,e);
        String reason=e.getReason();
        return reply(e.getStatusCode().value(),reason==null||reason.isBlank()?"Request failed":reason);
    }
    @ExceptionHandler(NoSuchElementException.class)
    ResponseEntity<Map<String,String>> missing(NoSuchElementException e,HttpServletRequest request)throws Exception{
        apiOnly(request,e);
        return reply(404,"Not found. It may have been removed.");
    }
    /** An unreadable upload, including a PDF with no extractable text. */
    @ExceptionHandler(IOException.class)
    ResponseEntity<Map<String,String>> unreadable(IOException e,HttpServletRequest request)throws Exception{
        apiOnly(request,e);
        return reply(400,"Could not read this file. Check that it is a readable PDF, BibTeX or RIS file.");
    }
    /** A service this server depends on, such as Zotero or a metadata source, did not answer. */
    @ExceptionHandler({RestClientException.class,IllegalStateException.class})
    ResponseEntity<Map<String,String>> upstream(Exception e,HttpServletRequest request)throws Exception{
        apiOnly(request,e);
        return reply(502,"A source service did not answer. Check that it is running, then try again.");
    }
}

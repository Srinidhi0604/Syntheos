package dev.litreview.web;

import dev.litreview.service.AlphaFoldService;
import dev.litreview.service.FoldService;
import dev.litreview.service.MutationProposer;
import dev.litreview.service.MutationService;
import dev.litreview.service.ProteinSources;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import java.util.Map;

/** The one place that turns the structure service's failures into HTTP statuses, always with a {"message": ...} body. */
@RestControllerAdvice(assignableTypes={StructureController.class,MutationController.class,ProteinStructureController.class,ClaimController.class})
public class StructureErrors {
    /** Thrown by an endpoint when what was asked for does not exist: 404. */
    public static class NotFound extends RuntimeException{public NotFound(String message){super(message);}}

    @ExceptionHandler(IllegalArgumentException.class) ResponseEntity<?> badInput(IllegalArgumentException e){return reply(400,e.getMessage());}
    @ExceptionHandler(NotFound.class) ResponseEntity<?> notFound(NotFound e){return reply(404,e.getMessage());}
    @ExceptionHandler(AlphaFoldService.NotFound.class) ResponseEntity<?> alphaFoldNotFound(AlphaFoldService.NotFound e){return coded(404,e.code(),e.getMessage());}
    @ExceptionHandler(AlphaFoldService.ProviderException.class) ResponseEntity<?> alphaFoldProvider(AlphaFoldService.ProviderException e){return coded(e.status(),e.code(),e.getMessage());}
    @ExceptionHandler(MutationProposer.AiUnavailable.class) ResponseEntity<?> noAi(MutationProposer.AiUnavailable e){return reply(503,e.getMessage());}
    @ExceptionHandler(MutationService.NoScores.class) ResponseEntity<?> noScores(MutationService.NoScores e){return reply(404,e.getMessage());}
    @ExceptionHandler(dev.litreview.service.ClaimGraphService.Unknown.class) ResponseEntity<?> unknownProtein(dev.litreview.service.ClaimGraphService.Unknown e){return reply(404,e.getMessage());}
    @ExceptionHandler(FoldService.NoKey.class) ResponseEntity<?> noKey(FoldService.NoKey e){return reply(503,e.getMessage());}
    @ExceptionHandler(FoldService.Busy.class) ResponseEntity<?> busy(FoldService.Busy e){return reply(429,e.getMessage());}
    @ExceptionHandler(ProteinSources.Unavailable.class) ResponseEntity<?> unavailable(){return reply(503,"The structure service did not answer. Try again in a moment.");}

    private static ResponseEntity<?> reply(int status,String message){return ResponseEntity.status(status).body(Map.of("message",message));}
    private static ResponseEntity<?> coded(int status,String code,String message){
        String safeMessage=message==null||message.isBlank()?"The structure request failed.":message;
        String safeCode=code==null||code.isBlank()?"structure-error":code;
        return ResponseEntity.status(status).body(Map.of("message",safeMessage,"code",safeCode));
    }
}

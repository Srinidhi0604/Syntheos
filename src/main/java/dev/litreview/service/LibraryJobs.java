package dev.litreview.service;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.stereotype.Service;

/** Background threads for library work, owned here so a controller never owns an executor and the threads are stopped with the app. */
@Service
public class LibraryJobs {
    private final ExecutorService general=Executors.newFixedThreadPool(3);
    private final ExecutorService zoteroPdfs=Executors.newSingleThreadExecutor();
    public void run(Runnable job){general.submit(job);}
    /** Zotero PDF downloads, one at a time. */
    public void runZoteroPdfs(Runnable job){zoteroPdfs.submit(job);}
    @jakarta.annotation.PreDestroy void stop(){general.shutdown();zoteroPdfs.shutdown();}
}

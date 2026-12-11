package dev.litreview.research;

import dev.litreview.service.LiteratureSearchService;

/** The literature search seam: one query in, ranked papers and provider messages out. */
@FunctionalInterface
public interface PaperSearch {
    LiteratureSearchService.Result search(String query);
}

# Plan 055 — Measure the AlphaFold cache, then bound only what needs bounding

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk:** low. **Depends on:** plan 049 DONE (same methods). **Priority:** low. This plan may legitimately end as "measured, not needed".
- **Re-graded after measuring.** The audit said "three unbounded never-evicting caches". True in code, but on this machine the real cache holds **3 structures in 27 KB** (`data/structure-cache/structures.json`: 28,099 bytes, 27 fields per record, about 9 KB each, most of it the protein sequence). At that scale nothing is wrong. It becomes a cost at thousands of structures, because `saveStructures()` rewrites the whole file on every save. So: measure the cost, and only fix what the numbers justify.

## What is and is not safe to bound

`AlphaFoldService.java:140-146`:

```java
    private final Map<String,Structure> structures=new LinkedHashMap<>();
    private final Map<String,ListingCache> listings=new LinkedHashMap<>();
    private final Map<String,Object> locks=new HashMap<>();
```

- **`structures` must not be evicted.** `cleanupCache`'s own comment (`:253-257`) says "Structure metadata and project references are kept; an evicted blob is re-fetched on demand". Saved protein projects reference structure ids; evicting a record would orphan a project.
- **`listings` is a TTL cache** (`metadataTtlMs`, `DEFAULT_TTL_MS`). Entries past their TTL are refetched anyway, so bounding it loses nothing.
- **`locks`** (`lockFor`, `:240`) creates one lock object per distinct key and never removes it: a small, real leak per distinct id.

## Steps

1. **Measure the save cost.** In a throwaway test (do not commit it), build a service on a temp dir and put 5,000 synthetic `Structure` records through `saveStructures()`; time it with `System.nanoTime()`. Also record the heap cost roughly (`Runtime` before/after, or file size). Put both numbers in your report.
   - **If one save at 5,000 records takes under 200 ms and the file is under ~50 MB: STOP the refactor part.** Do only step 2, and report "measured, not needed" with the numbers.
2. **Stop leaking lock objects.** Replace the `locks` map with a bounded striped lock (for example, a fixed array of 64 objects indexed by `Math.floorMod(key.hashCode(), 64)`), which removes the map and its growth. Two keys sharing a stripe only serialize against each other, which is already what the per-key lock tolerates. Keep the existing "downloads once under two threads" test passing (`AlphaFoldServiceTest.java:~318`).
3. **Only if step 1's numbers justify it:** cap `listings` at a configured size with oldest-first removal (a `LinkedHashMap` with `removeEldestEntry`, accessed only under `cacheLock`), and make the structure save incremental. For the incremental save, **stop and propose a design in the report** rather than implementing one: replacing a single JSON file with per-record files changes the on-disk format and needs a migration, which is a decision for a human.

## Conventions to match

Compact Java in this file; test style as in plan 049.

## Scope

**In scope:** `AlphaFoldService.java` (`locks`, `lockFor`, and — only if step 3 is reached — the `listings` map), `AlphaFoldServiceTest.java`.

**Out of scope — do not touch:** `structures` eviction, the on-disk file names and formats, blob eviction (`cleanupCache`'s policy), TTLs.

## Done criteria

```bash
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test -Dtest=AlphaFoldServiceTest   # pass
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test                               # all pass
grep -n "Map<String,Object> locks" src/main/java/dev/litreview/service/AlphaFoldService.java                              # no hit after step 2
```

The report must contain the two measured numbers from step 1.

## Stop and report instead of improvising if

step 1 shows the cache is fine at 5,000 records (then close the plan with the numbers), or step 3 would require changing the on-disk format.

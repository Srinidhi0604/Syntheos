# Plan 049 — AlphaFold cache saves must serialize a snapshot, not the live map

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk of the fix:** low. **Depends on:** nothing. **Land before plan 055** (the cache refactor), which rewrites the same methods.
- **Severity:** HIGH for reliability, no security impact. Confirmed by reading; the failure itself is a timing race and I did not reproduce it, so the test below is written to pass deterministically after the fix and to fail intermittently before it.

## Why this matters

`AlphaFoldService` keeps its structure and listing caches in two `LinkedHashMap`s that every writer mutates under `synchronized(cacheLock)`. The two methods that persist them to disk serialize those same maps **without taking the lock**. Jackson iterating a `LinkedHashMap` that another thread is mutating throws `ConcurrentModificationException`. The `catch` around it only logs at WARN, so the symptom is a missing `structures.json` update: coordinates already downloaded become orphans, and the next restart cannot find them and downloads again.

A second, quieter problem sits beside it: two overlapping saves write temp files and then move them into place. Whichever finishes last wins, even if its data is older.

## Current state

`src/main/java/dev/litreview/service/AlphaFoldService.java`, fields (`:140-146`):

```java
    private final Object cacheLock=new Object();
    private final Map<String,Structure> structures=new LinkedHashMap<>();
    private final Map<String,ListingCache> listings=new LinkedHashMap<>();
    private final Map<String,Object> locks=new HashMap<>();
```

The writers (all correct, under the lock) — for example `:585-586`:

```java
                            synchronized(cacheLock){structures.put(updated.id(),updated);}
                            saveStructures();
```

and `:433-437`:

```java
                synchronized(cacheLock){
                    for(Structure m:models)structures.put(m.id(),m);
                    listings.put(accession,freshListing);
                }
                saveStructures();saveListings();
```

The savers (`:202-210`):

```java
    private void saveStructures(){
        try{writeJsonAtomic(cacheDir.resolve("structures.json"),structures);}
        catch(Exception e){log.warn("Cannot save AlphaFold structure cache: {}",e.toString());}
        if(blobBytes()>maxCacheBytes)cleanupCache(Set.of());
    }
    private void saveListings(){
        try{writeJsonAtomic(cacheDir.resolve("predictions.json"),listings);}
        catch(Exception e){log.warn("Cannot save AlphaFold prediction cache: {}",e.toString());}
    }
```

Call sites of the savers: `:437` (both), `:456`, `:586`, `:614`, `:678`. `writeJsonAtomic` (`:211-219`) creates a temp file in the cache dir, writes, moves it over the target, and deletes the temp in `finally`.

Related, lower confidence (reasoned from the code, not reproduced): `cleanupCache(Set.of())` (`:258-290`) first deletes every blob that no structure references (`if(!refs.containsKey(blobRef(...)))deleteQuietly(p)`). A download writes its blob to disk **before** `structures.put` registers it (the blob is written at `:~580`, the map updated at `:585`). If another thread's save triggers cleanup in that gap, the new blob looks orphaned and is deleted. The window is small and only opens while the cache is over its size limit (`:205`).

## Conventions to match

- Compact Java style in this file (no space after `if`/`for`/`catch`, one-line bodies). Match it; do not reformat neighbouring code.
- Tests: `AlphaFoldServiceTest.java`. The existing concurrency test (`:~310-330`, "downloads once under two threads") shows the house pattern: `CountDownLatch go`, a small `ExecutorService`, `AtomicReference<Throwable> failure`, `a.get(5,TimeUnit.SECONDS)`. Mirror it.

## Scope

**In scope:** `AlphaFoldService.java` (`saveStructures`, `saveListings`, `writeJsonAtomic`'s callers, and the orphan sweep in `cleanupCache`), `AlphaFoldServiceTest.java`.

**Out of scope — do not touch:** cache eviction policy, TTLs, the `locks` map (plan 055), blob layout on disk, `Structure`/`ListingCache` records, any JSON file format.

## Steps

1. **Serialize a snapshot, one writer at a time.** Add `private final Object saveLock=new Object();`. In each saver, take `saveLock`, copy the map **inside** `synchronized(cacheLock)` (`new LinkedHashMap<>(structures)`), release `cacheLock`, then write the copy. Taking the snapshot inside `saveLock` means a later save always snapshots later state, so an older snapshot can never overwrite a newer file. Never call a network or disk operation while holding `cacheLock`: the snapshot copy is the only work under it.
   - *Verify:* `grep -n "writeJsonAtomic(cacheDir" src/main/java/dev/litreview/service/AlphaFoldService.java` shows both calls writing a local copy, not a field.

2. **Make a save failure visible, not just logged.** Keep the catch (a failed cache write must not fail the user's request) but log at ERROR with the exception, and remember the failure in an `AtomicReference<String> lastSaveError` surfaced in the existing `cacheStatus()` record **only if** adding a field does not change its JSON shape for existing callers (check `CacheStatus` consumers with `grep -rn "CacheStatus\|cacheStatus" src`). If it would, log only, and say so in the report.

3. **Do not sweep a blob that was just written.** In `cleanupCache`'s orphan loop, skip a blob whose last-modified time is within the last 60 seconds (`Files.getLastModifiedTime`). A truly orphaned blob is still removed on the next sweep. Add a constant with a one-line comment naming the race.

4. **Test.**
   - *Persistence under concurrency:* build a service on a temp dir; from 8 threads released by one latch, call `metadata(id)` for 8 distinct model ids (the `FakeSources`/`standardFetcher()` helpers already produce several); wait; construct a **new** service on the same dir; assert all 8 structures are present with the coordinates the first service saved. Fails intermittently before the fix, always passes after.
   - *Fresh blob survives a sweep:* write a blob file, call `cleanupCache(Set.of())` immediately, assert it still exists; set its mtime to 2 minutes ago, call again, assert it is gone.

## Done criteria

```bash
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test -Dtest=AlphaFoldServiceTest   # pass
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test                               # 215 + new, all pass
# run the persistence test 20 times; it must never fail:
for i in $(seq 20); do JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o -q test -Dtest=AlphaFoldServiceTest#persistenceSurvivesConcurrentSaves || break; done
git diff --stat   # only the two in-scope files
```

## Maintenance note

The rule is "no field map is serialized without a snapshot". Plan 055 turns these into bounded caches; whoever writes it must keep the snapshot step. `cleanupCache`'s 60-second grace period is a heuristic: if downloads can take longer than that to register, raise it.

## Stop and report instead of improvising if

- the persistence test fails after step 1 (it means a mutation exists that is not under `cacheLock`: grep for `structures.` and `listings.` outside `synchronized(cacheLock)` and report each);
- `CacheStatus` is serialized by a front-end file that would break on a new field (step 2).

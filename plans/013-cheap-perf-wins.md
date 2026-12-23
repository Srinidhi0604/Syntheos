# 013 — Three cheap fixes on hot read paths

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 3 · **Effort:** S · **Risk:** low · **Confidence:** HIGH

## Why this matters

Three independent, small, local changes. Each removes work from a path that runs on every
page load or poll. None changes behaviour. They are grouped because they are all "the
right call already exists, this code just doesn't make it".

### (a) The agent page deep-copies the entire workspace every 2.5 seconds

`AgentWorkspaceController.java:166`:

```java
private WorkspaceState.AgentSession find(String id){return workspace.state().sessions.stream().filter(s->s.id.equals(id)).findFirst().orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Session not found"));}
```

`workspace.state()` is a full Jackson round-trip of everything —
`WorkspaceService.java:26`:

```java
public synchronized WorkspaceState state(){return mapper.convertValue(state,WorkspaceState.class);}
```

The live `data/workspace.json` is **1.9 MB** with 13 sessions and an *empty* library. The
agent page polls `/api/agent/sessions/{id}` every 2.5 s while a run is active
(`agent-workspace.js`), so each poll serialises and deserialises 1.9 MB under the global
workspace monitor — blocking every other reader and writer — to pick one session out of a list.

`WorkspaceService` already has exactly the right method, `:90`:

```java
/** A copy of one session, if it exists. */
public synchronized Optional<WorkspaceState.AgentSession> session(String id){return state.sessions.stream().filter(s->s.id.equals(id)).findFirst().map(s->mapper.convertValue(s,WorkspaceState.AgentSession.class));}
```

It copies one session. `find()` simply does not call it.

### (b) `duplicatePairs()` re-tokenises every title inside the inner loop

`WorkspaceService.java:69` — one physical line, O(n²) over the library, with the title
preparation *inside* the inner loop:

```java
String x=a.getTitle().toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim(),y=b.getTitle().toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim();Set<String> sx=new HashSet<>(Arrays.asList(x.split(" "))),sy=new HashSet<>(Arrays.asList(y.split(" ")));
```

So each title is lowercased, regex-replaced, split and hashed **n times**, once per pairing.
It also linearly scans `state.duplicateDecisions` for every pair.

It runs on every `/api/library` request — `LibraryController.java:23` calls
`workspace.duplicatePairs()` in the same handler that already pays for a `state()` deep
copy — and `library.js` re-hits that endpoint every 5 s while any retrieval is pending.
At 1,000 papers that is 499,500 pairs × 2 tokenisations ≈ a million string allocations per
request, every 5 seconds.

### (c) `score()` re-lowercases every paper's full text inside a comparator

`LiteratureSearchService.java:110-111`:

```java
String title=...toLowerCase(Locale.ROOT),abstractText=...toLowerCase(Locale.ROOT),full=Objects.toString(p.getFullText(),"").toLowerCase(Locale.ROOT),conclusion=...toLowerCase(Locale.ROOT);
Set<String> terms=new LinkedHashSet<>();for(String t:query.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+"))...
```

Four fresh lowercased copies — including `fullText`, which can be tens of KB — plus a
rebuilt query term set, on **every call**. And it is used as a comparator key extractor,
`:22` and `:65`:

```java
library.stream().filter(p->score(p,query)>0).sorted(Comparator.comparingDouble((Paper p)->score(p,query)).reversed())...
```

`Comparator.comparingDouble` re-invokes the extractor on every comparison, so `score` runs
roughly n + n·log n times. For a 500-paper library with 50 KB of full text each that is
hundreds of megabytes of transient garbage per search — and the filter on the same line
calls it once more per paper.

## Scope

**In scope:** `web/AgentWorkspaceController.java` (`find` only);
`service/WorkspaceService.java` (`duplicatePairs` only);
`service/LiteratureSearchService.java` (`score` and the two sort sites).

**Out of scope:**
- `state()`'s deep-copy-on-read design itself, and the write amplification — plan 014.
- Moving `duplicatePairs` off `/api/library` onto its own lazy endpoint. That changes the
  client contract; worth doing, but it is a separate decision. This plan only makes the
  existing call cheap.
- The scoring *formula*. Only when it is computed changes, never the number it returns.
- `library.js`'s 5 s poll and its own re-render cost — plan 016.

## Steps

### 1. Make `find()` copy one session instead of all state

```java
private WorkspaceState.AgentSession find(String id){return workspace.session(id).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Session not found"));}
```

Check every caller of `find()` in that controller first. If any relies on a side effect of
having the whole state in hand, report it rather than changing its semantics.

### 2. Hoist tokenisation out of `duplicatePairs`'s loops

Precompute once per paper, before the nested loops, then index into the arrays:

```java
int n=state.library.size();
List<Set<String>> tokens=new ArrayList<>(n);
for(Paper p:state.library)tokens.add(new HashSet<>(Arrays.asList(Objects.toString(p.getTitle(),"").toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim().split(" "))));
```

Then the inner loop uses `tokens.get(i)` and `tokens.get(j)`. n tokenisations instead of n².

While here, replace the per-pair linear scan of `state.duplicateDecisions` with a map built
once before the loops, keyed on the normalised pair string the code already constructs
(`a.getId().compareTo(b.getId())<0?a+":"+b:b+":"+a`).

The algorithm stays O(n²) in *comparisons* — that is inherent to all-pairs matching and is
not what this plan fixes. Only the per-pair constant cost changes.

### 3. Compute each score once per sort

At `:22` and `:65`, materialise `(score, paper)` pairs before sorting instead of scoring
inside the comparator. A record or a `Map.Entry` is fine; match the file's existing style.

For `:22`, note the filter already calls `score` — compute once and use the same value for
both the filter and the sort:

```java
record Scored(Paper paper,double score){}
library.stream().map(p->new Scored(p,score(p,query))).filter(s->s.score()>0)
    .sorted(Comparator.comparingDouble(Scored::score).reversed())
    .forEach(s->papers.put(key(s.paper()),s.paper()));
```

`:65` adds retrieval-status bonuses to the score inside its comparator; keep that
arithmetic identical, just compute it once per paper.

Then hoist the query term set out of `score` — it depends only on `query`, not on the
paper. Compute it in the caller and pass it in, or add a private overload taking the
prepared terms. Do **not** cache it in a field; `LiteratureSearchService` is shared and a
mutable field would be a concurrency bug.

Leave the per-paper `toLowerCase` calls where they are. Caching lowercased full text on
`Paper` would be a real win but it is a model change with persistence implications —
out of scope, note it for plan 014.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# (a) the controller no longer deep-copies all state to find one session:
grep -c 'workspace.state()' src/main/java/dev/litreview/web/AgentWorkspaceController.java
# => must be strictly lower than before (record the before value first)
grep -c 'workspace.session(' src/main/java/dev/litreview/web/AgentWorkspaceController.java  # => at least 1

# (b) tokenisation happens once per paper, not per pair — the regex must appear
#     before the loops, not inside them:
awk '/for\(int i=0/{loop=NR} /\[\^\\\\p\{L\}\\\\p\{N\}\]\+/{print "tokenise at "NR", loop starts at "loop}' \
  src/main/java/dev/litreview/service/WorkspaceService.java
# the tokenise line number must be SMALLER than the loop line number

# (c) score is not called from inside a comparator:
grep -n 'comparingDouble((Paper p)->score' src/main/java/dev/litreview/service/LiteratureSearchService.java | wc -l  # => 0

./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
```

**Behaviour must be identical.** That is the whole risk profile of this plan, so prove it
rather than assuming it. With the app running and papers in the library, capture before and
after:

```bash
curl -s 'http://127.0.0.1:8080/api/library' -o /tmp/lib-before.json      # BEFORE the change
curl -s 'http://127.0.0.1:8080/search?q=protein+stability' -o /tmp/search-before.html
# ... apply the change, restart ...
curl -s 'http://127.0.0.1:8080/api/library' -o /tmp/lib-after.json
curl -s 'http://127.0.0.1:8080/search?q=protein+stability' -o /tmp/search-after.html

python3 -c "
import json
a=json.load(open('/tmp/lib-before.json')); b=json.load(open('/tmp/lib-after.json'))
assert a==b, 'library response changed — duplicatePairs or ordering is not identical'
print('library response byte-identical')
"
diff <(grep -o 'data-doi=\"[^\"]*\"' /tmp/search-before.html) \
     <(grep -o 'data-doi=\"[^\"]*\"' /tmp/search-after.html) && echo "search ordering identical"
```

If the search *ordering* differs, the score arithmetic changed — revert and find the
difference. Ties may reorder if the sort is not stable; `Stream.sorted` is stable, so
identical input should give identical output.

## Test plan

No new unit tests are required — this plan is behaviour-preserving by construction, and the
before/after response comparison above is the real assertion. Record both outputs in the
report.

If you want one cheap regression test, add it for `score`: build two papers with known
fields, assert the exact double each gets, then assert the refactored sort returns them in
the expected order. Follow the house pattern (read
`src/test/java/dev/litreview/service/WorkpadAnalysisTest.java`; plain JUnit 5, static
`Assertions.*`, package-private, compressed formatting, no mock library). `score` is
private — either test it through `search` with a fake, or widen it to package-private and
say so.

Do **not** write a performance assertion. Timings are machine-dependent and will flake.

## Maintenance note

- `workspace.state()` is correct for handlers that genuinely render whole-library views;
  this plan does not forbid it. The rule is narrower: never call it to retrieve one item by
  id. There are other single-item lookups in the controllers worth checking against that
  rule.
- Step 3 removes `score` from the comparator. If someone later adds a new sort over papers,
  the same trap is one line away — `Comparator.comparingDouble` with an expensive extractor
  looks completely innocent.
- Watch in review: any reintroduction of per-pair work inside `duplicatePairs`'s loops.
  The pairing is O(n²); the constant factor is the only thing under anyone's control.

## If something unexpected is true, stop

- If the `/api/library` response is **not** byte-identical after step 2, stop. Either the
  tokenisation differs (check `Objects.toString` vs the original `getTitle()` — the
  original would NPE on a null title, the replacement would not) or the decision-map
  lookup differs from the original linear scan.
- If `find()`'s callers turn out to need sibling sessions, report it rather than reverting;
  a narrower copy method may be the right answer.
- If search ordering changes, do not "fix" it by adjusting the expected output. The
  arithmetic must be preserved exactly; find what changed.

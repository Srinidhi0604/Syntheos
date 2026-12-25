# 032 — The private-notes provider override rides a ThreadLocal, and works by coincidence

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 3 · **Effort:** M · **Risk:** medium · **Confidence:** HIGH
- **Audit finding:** 10

## Why this matters

A research run started from handwritten notes must go to Agnes, whatever provider the rest
of the app uses. That is a privacy decision, not a preference: the notes are the user's own
handwriting, and the app's default provider may be Gemini, OpenRouter, OpenAI or a local
endpoint depending on which environment variables happen to be set.

The decision is enforced with a thread-local variable. `ResearchRun.java:110`:

```java
worker.submit(session.owner.isBlank() ? work : () -> AiProvider.with(AiProvider.notesAgnes(), work));
```

and `AiProvider.java:34,46,50`:

```java
private static final ThreadLocal<Config> ONLY=new ThreadLocal<>();
public static void with(Config c,Runnable work){ONLY.set(c);try{work.run();}finally{ONLY.remove();}}
public static Config resolve(){ if(ONLY.get()!=null)return ONLY.get(); ... }
```

This is correct today only because every stage of the run happens on the one worker thread
that `with` wrapped. Nothing in the type system, and no test, says it must.

The consequence of breaking that is silent and severe. Move any stage to a thread pool — to
screen papers in parallel, to fetch two sources at once, to add a timeout with
`CompletableFuture` — and `ONLY.get()` on the new thread returns null, `resolve()` falls
through to the app default, and the contents of someone's private notes are sent to whatever
provider that is. Nothing fails. Nothing logs. The run completes and looks right.

Parallelising a stage is an ordinary, attractive change: the run makes "~4, plus up to 6
per-paper" model calls and they are the slowest part of the app. So this is a trap laid in
the path of the next performance improvement.

### A seam for exactly this already exists

`Model` (`research/Model.java`) is a one-method interface, and `ResearchRun` already takes
one and hands it to all ten stages (`ResearchRun.java:54,58`; `ChartData`, `VerdictJudge`,
`ResearchAgent`, `Screening`, `ReportWriter`, `GridBuilder`, `CrossPaperAnalysis`,
`GapFinder`, `Extraction`). Its doc comment says "the live adapter uses the configured
provider; checks pass a fake" — which is precisely a per-run provider choice, already
plumbed to every call site, already exercised by `ResearchRunCheck` and five unit tests.

The ThreadLocal is a second, weaker mechanism doing the same job as a seam that is already
there and already works.

### Two other places read it, and they are the subtle part

`ONLY` is not only read by `resolve()`. It also changes two behaviours inside `chat()`:

- `AiProvider.java:83` — raises the token ceiling: `ONLY.get()==null?maxTokens:Math.max(maxTokens,NOTES_TOKENS)`, because Agnes returned empty or truncated answers at lower limits.
- `AiProvider.java:97` — retries once when a notes run gets an empty or damaged answer.

Both must survive. They are properties of *this run*, not of this thread, which is the same
argument the rest of this plan makes. Carrying only the provider across and quietly dropping
these two would reintroduce the empty-answer bug the comment at `:36` records.

## Scope

**In scope:** `service/AiProvider.java`, `research/Model.java`, `research/ResearchRun.java`,
and any stage constructor that needs to pass the choice through. New tests under
`src/test/java/dev/litreview/research/`.

**Out of scope:**
- `web/NotesController.java:38,79` and `web/AgentWorkspaceController.java:88`. These call
  `notesAgnes()` only to ask whether it is configured, for a readiness message. They do not
  run anything and need no change.
- `ResearchRun.java:349`, which passes `notesAgnes().model()` as a *label* into the verdict
  record. Leave it; changing what is recorded is a different question.
- The provider precedence in `resolve()` (`SYNTHEOS_PROVIDER`, key order, fallbacks). Do not
  touch it. This plan changes *where the choice is stored*, never *what is chosen*.
- `SourceReceipt` and `LlmExtractionService.lastMode`, which are separate ThreadLocals with
  separate jobs. They have the same shape and are not this bug; note them and move on.

## Steps

### 1. Prove the trap is real before changing anything

Do not take this plan's word for it. Write a throwaway check that calls
`AiProvider.with(someConfig, work)` where `work` submits a model call to a second thread, and
confirm that the second thread resolves the *default* provider rather than `someConfig`.

`tools/ResearchRunCheck.java:132-136` already builds a local `AiProvider.Config` against a
stub HTTP server and drives `with(...)`; copy that setup. **If the second thread somehow
does see the override, stop and report** — it would mean something inherits the value
(an `InheritableThreadLocal` somewhere, or a structured-concurrency scope) and the whole
premise here is wrong.

Record what the second thread actually resolved. That is the evidence this plan exists for.

### 2. Carry the run's provider on `Model`, not on the thread

Give the run one `Model` that already knows its provider, and hand it to the stages as
`ResearchRun` already does:

```java
static Model live() { ... }                 // existing: resolve() per call
static Model using(AiProvider.Config c) { ... }  // new: this config, always
```

`ResearchRun.submit` then picks the model for the session instead of wrapping the work:

```java
Model model = session.owner.isBlank() ? Model.live() : Model.using(AiProvider.notesAgnes());
```

The ten stages are constructed in `ResearchRun`'s constructor (`:58-70`), so they currently
share one `Model` fixed at construction while the provider varies per *session*. **Resolve
that mismatch explicitly** — it is the real design question in this plan, and there are two
honest answers:

- **(a)** Construct the stages per run rather than per `ResearchRun` bean. Cleanest, more allocation, touches the constructor.
- **(b)** Keep one set of stages and make the `Model` they hold consult a per-run value passed down the call chain.

Pick one, say which, and say why. Do not do half of each.

### 3. Keep the two behaviours that are not the provider

`NOTES_TOKENS` (`:83`) and the retry-once on an empty or damaged answer (`:97`) currently key
off `ONLY.get()!=null`. Move them onto the config the run carries — a flag or a field on
`Config` — so they travel with the run, not the thread. Verify both still apply on a notes
run and still do *not* apply on an ordinary one.

### 4. Remove `ONLY`, or say plainly why it stayed

With the stages taking the run's provider, `ONLY`, `with(...)` and the three reads of it
should be deletable. If something still needs it — a path this plan did not find —
**do not leave it half-removed**. Either finish, or stop and report what still needs it,
with the file and line.

### 5. Test what the ThreadLocal could never express

The point of the change is that the choice survives a thread hop. Write that test:

```
aPrivateRunStaysOnAgnesWhenAStageMovesToAnotherThread
```

Build a `ResearchRun` with a fake `Model` that records the provider it was asked for, run a
stage on a pool thread, and assert the notes provider is still the one used. This test must
fail against the current `ONLY` implementation — run it against the old code and confirm it
does, or it is not testing what it claims.

Add the complement: an ordinary run (`owner` blank) must still use the configured default.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# The ThreadLocal is gone (or its survival is explained in the report):
grep -c 'ThreadLocal<Config>' src/main/java/dev/litreview/service/AiProvider.java   # => 0
grep -c 'AiProvider.with(' src/main/java/dev/litreview/research/ResearchRun.java    # => 0

# The run carries its provider instead:
grep -c 'using(' src/main/java/dev/litreview/research/Model.java                     # => at least 1

# The two notes-only behaviours still exist somewhere:
grep -c 'NOTES_TOKENS' src/main/java/dev/litreview/service/AiProvider.java           # => at least 2

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
```

`ResearchRunCheck` exercises the private-run path and must keep passing untouched. If it
needs editing to accommodate the change, that is a signal the public behaviour moved — say
so explicitly rather than adjusting the check quietly.

## Test plan

- The new thread-hop test above, confirmed failing on the old code first.
- The existing `ResearchRunCheck` private-run assertions, unchanged.
- `VerdictJudgeTest`, `GapFinderTest`, `ReportWriterTest` already pass fakes through `Model`;
  they should need no change at all. If they do, the seam moved in a way this plan did not
  intend.

A manual run against a live Agnes key is **not** required and should not be attempted as
part of this plan — the fake `Model` proves the routing, and a live call proves only that a
key works.

## Maintenance note

- The reason to do this is not that the current code is wrong — it is correct today. It is
  that its correctness depends on a property no test states and no type enforces, and the
  failure mode is silent data disclosure rather than an exception. Say that in the commit
  message; a reviewer who reads it as a refactor will not understand why it was worth doing.
- `SourceReceipt` and `LlmExtractionService.lastMode` are the same pattern. They are not in
  scope, but if a later change parallelises a stage, check them too.
- Watch in review: any new `ThreadLocal` in a path a model call can reach.

## If something unexpected is true, stop

- If step 1 shows the override *does* survive a thread hop, stop. The finding is wrong and
  the plan should be withdrawn, not worked around.
- If the per-run provider turns out to need threading through more than about three call
  sites in the stages, stop and report the shape. It may mean the stages want the config
  rather than the `Model`, which is a different change.
- If removing `ONLY` breaks `tools/ResearchRunCheck.java:134`, read that check closely before
  editing it: it is the only existing automated statement of this behaviour.

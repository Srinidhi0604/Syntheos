# Plan 051 — Four small confirmed defects, each with its own test

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** M in total, S each. **Risk of the fix:** low. **Depends on:** nothing. The four parts are independent; do them in order and stop after any part that hits a stop condition without blocking the others.
- **One audit finding was dropped from this plan after checking it.** The first pass flagged `agent-report.html:67-68` (`th:src` / `th:href` on `v['url']` with no `SafeUrl`). I traced the value: it is either a server path (`/api/agent/sessions/.../visuals/...`, `VisualService.java:41,102,124`) or goes through `media()` (`VisualService.java:72-75`), which throws unless the URL starts with `https://`. A `javascript:` URL cannot reach the template. Not a defect; recorded in `plans/README.md` as rejected.

## A. `DossierStore.list()` throws for every dossier when one file lacks a `context`

`src/main/java/dev/litreview/service/DossierStore.java:47-60`:

```java
    public List<Summary> list()throws IOException{
        List<Summary> out=new ArrayList<>();
        for(Path f:json.list(dir,"*.json")){
            try{
                var d=json.read(f,HypothesisDossier.Dossier.class);
                String h=d.context().hypothesis();
                out.add(new Summary(...));
            }catch(IOException unreadable){/* a damaged file is skipped, not allowed to hide the others */}
        }
```

The comment states the intent: one damaged file must not hide the others. But the `catch` is `IOException` only. A file that parses (`{"id":"x"}`) leaves `d.context()` null, and `.hypothesis()` throws `NullPointerException`, which is not caught, so the whole listing (and the dossier page that calls it) fails.

- **Step A1:** widen the guard to what the comment promises: handle `d.context()==null` (treat the hypothesis as `""`) **and** also catch `RuntimeException` around the per-file read. Keep the skipped-file behaviour.
- **Test (A1):** write `{"id":"00000000-0000-0000-0000-000000000000"}` into the store directory beside a valid dossier; assert `list()` returns the valid one and does not throw. Follow the existing `DossierStore` test (`grep -rln DossierStore src/test`).

## B. `FoldService` releases its permit while the timed-out request is still running

`src/main/java/dev/litreview/service/FoldService.java:67-79`:

```java
        if(!folding.tryAcquire())throw new Busy();
        try{
            String pdb;
            try{pdb=CompletableFuture.supplyAsync(()->post.apply(FOLD_URL,requestBody(seq)),runner).orTimeout(BUDGET_MS,TimeUnit.MILLISECONDS).join();}
            catch(Exception e){throw new ProteinSources.Unavailable(e);}
            ...
        }finally{folding.release();}
```

`orTimeout` completes the returned future exceptionally; it does **not** cancel the task running on `runner`. After a timeout, `finally` releases the permit and the request returns, while the call to the fold service is still in flight. A second caller is then admitted while the first still occupies the provider, which defeats the one-at-a-time limit the permit exists for.

- **Step B1:** read how `runner` and `folding` are declared (`grep -n "runner\|folding" FoldService.java`). Release the permit when the **task** completes, not when the request gives up: keep a reference to the `CompletableFuture` returned by `supplyAsync`, add `.whenComplete((r,e)->folding.release())` to it, and remove the `finally` release. Preserve the case where `tryAcquire` succeeded but `supplyAsync` throws before scheduling (release in that `catch`).
- **Test (B1):** with an injected `post` that blocks on a latch longer than a test-shortened budget (see whether `BUDGET_MS` is overridable; if it is a `static final`, add a package-private constructor parameter rather than a sleep), assert the first call throws `Unavailable`, a second call immediately gets `Busy`, and after the latch is released a third call is admitted.
- **Stop if** `runner` is a multi-thread pool sized so a second fold would not actually contend with the first — then the permit is guarding something else and this part needs a human decision.

## C. The OCR rate limit is spent before the request is validated

`platform/server.mjs:135-141`:

```js
  if(/^\/api\/workpad\/ocr(?:[;\/]|$)/.test(ocrPath)&&req.method==='POST'){
    ocr=ocr.filter(t=>Date.now()-t<60000);
    if(ocr.length>=6){res.setHeader('Retry-After','60');return json(res,429,{error:'OCR limit reached. Retry in one minute.'})}
    ocr.push(Date.now());
    if(ocrPath!=='/api/workpad/ocr')return json(res,404,{});
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(res,415,{});
    return recognize(req,res,json);
  }
```

`ocr.push` happens before the 404 and 415 checks, so six requests with a wrong path or content type use up the minute's quota for everyone, and then real OCR returns 429. (The route is behind sign-in, so this is an availability annoyance for the signed-in user, not an anonymous attack.)

- **Step C1:** move `ocr.push(Date.now())` below the two rejections, immediately before `return recognize(...)`. Leave the 429 check where it is.
- **Test (C1):** in `platform/auth.test.mjs` style (start the gateway with the existing helper, sign in), send 7 `POST /api/workpad/ocr` requests with `content-type: text/plain` and assert each is `415`, not `429`. This needs no Spring or OCR backend because the rejection happens before `recognize`. If the harness cannot sign in without Spring, **STOP and report** and propose the test as a follow-up.

## D. A proposal on a different chain is checked against the wrong residues

`pipeline.py:205-209` (the gate) looks up each protected site number **in the proposal's chain**:

```python
        for cat_num in catalytic_sites:
            if cat_num in chain:
                for a1 in target_res:
                    for a2 in chain[cat_num]:
```

where `chain = self.model[chain_id]` and `chain_id` is the *proposal's* chain, while `catalytic_sites` is a list of numbers for the **requested** chain (`ctx["chain_id"]`). `functional_site_analysis.py:281-282` additionally skips every site whose `chain_id` differs from the proposal's. `_refuse_proposal` (`pipeline.py:560-580`) only refuses a proposal when its chain is absent from the model, so an AI proposal naming another chain is evaluated. For a homo-oligomer, residue 35 of chain B happens to be the same site by symmetry and the answer is approximately right; for anything else the active-site distance is measured to an unrelated residue and the functional assessment finds no site at all.

I confirmed the mechanism by reading. I did not construct a failing run, because it needs the model to propose another chain.

- **Step D1:** make the intended scope explicit. In `_refuse_proposal`, when `chain != ctx["chain_id"]`, return a rejection with the reason `"Proposals are checked against chain <X>; <Y> was proposed"` (the existing refusal dict shape at `:571-578`). Do not widen the gate to multi-chain in this plan.
- **Test (D1):** in `tests/test_pipeline.py`, a proposal with `chain="B"` on a two-chain model with `ctx["chain_id"]=="A"` is `REJECTED` with that reason and never reaches `physics.evaluate` (monkeypatch it to fail the test if called). A proposal on chain `A` is unaffected.
- **Stop if** the design prompt tells the model it may propose other chains (`grep -n "chain" pipeline.py | grep -i prompt`): then this is a product decision, not a bug, and the right fix is multi-chain site support, which is out of scope.

## Conventions to match

- Java files: compact style, JUnit 5. Node: terse ESM, `node:test`. Python: `pytest`, long descriptive test names. Read one existing test in each language before writing.

## Scope

**In scope:** `DossierStore.java` + its test; `FoldService.java` + its test; `platform/server.mjs` + a test beside `platform/auth.test.mjs`; `pipeline.py` (`_refuse_proposal` only) + `tests/test_pipeline.py`.

**Out of scope — do not touch:** `GateClient.java` (fixed earlier in this session), the OCR provider, `functional_site_analysis.py`, anything else in `pipeline.py`.

## Done criteria

```bash
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test                  # all pass
.venv/bin/python -m pytest -q && .venv/bin/ruff check .                                                      # all pass, clean
node --test platform/auth.test.mjs platform/shared-boards.test.mjs                                           # all pass
git diff --stat                                                                                              # only the in-scope files
```

## Stop and report instead of improvising if

any part's stop condition triggers; report that part and continue with the others.

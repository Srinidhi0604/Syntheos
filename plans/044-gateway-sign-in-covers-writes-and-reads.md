# Plan 044 — The gateway's sign-in gate must cover Spring's form writes and non-browser page reads

- **Written against:** `a98396e` (branch `main`), 2026-12-28. If `git diff a98396e -- platform/auth.mjs` is not empty, re-read the cited lines before editing.
- **Effort:** S. **Risk of the fix:** medium (it will break any unauthenticated script that posts these forms; see "Callers to check").
- **Depends on:** nothing. **Blocks:** nothing, but land it before any Tier 4 refactor.
- **Severity (measured, not assumed):** medium as risk, high as a boundary bug. The hole is not remotely reachable: the gateway binds loopback, and a cross-origin write is refused with 403 (proved below). It matters because accounts and organization-scoped boards now exist, and two routes ignore them.

## Why this matters

`platform/auth.mjs` is the product's authorization boundary. It answers 401 for private `/api/` routes and for `POST /admin/*`. Spring's classic form endpoints are not under either prefix, so a signed-out request is proxied straight through. Likewise the "redirect to /login" wall for pages only fires when the request looks like a browser navigation, so the same page fetched with `Accept: */*` renders.

Both were measured against the running gateway (`node --import ./platform/auth.mjs platform/server.mjs`, port 18080) with no cookie:

```
POST /library/add             -> 302 -> /library        (handler ran)
POST /reviews/create          -> 400                    (Spring validated the missing params)
POST /agent/remove  id=x      -> 302                    (handler ran)
POST /routines/run  id=nope   -> 302
GET  /api/library             -> 401                    (the contrast: gated)
GET  /workspace               -> 200                    (no Accept header: page renders)
GET  /workspace  Accept:text/html -> 303 /login?next=%2Fworkspace   (the intended behaviour)
POST /library/add  Origin: https://evil.example -> 403  (cross-site writes ARE refused)
```

So this is **not** CSRF. It is: a request with no session, from a non-browser client or a local process, reaches writes and rendered pages that the product's own sign-in is supposed to guard.

## Current state

`platform/auth.mjs:10-12`:

```js
const APP=/^\/(?:workspace|app|search|routines|imports|ingest|admin)(?:\/|$)/;
const OPEN=/^\/api\/(?:auth|shared)(?:\/|$)/;
const IDENTITY=/^\/(?:api\/(?:notes|agent)|app|workspace|agent|reports|reviews)(?:\/|$)/;
```

`platform/auth.mjs:173-178` (the write gate):

```js
  // Let the gateway return its normal 403 for foreign writes, even when signed out.
  const privateApi=path.startsWith('/api/')&&!OPEN.test(path)&&!crossSite(req);
  const adminWrite=path.startsWith('/admin/')&&req.method==='POST';
  if((privateApi||adminWrite)&&!await readSession(req)){
    req.resume();json(res,401,{error:'Sign in to use this API.'});return true;
  }
```

`platform/auth.mjs:190-194` (the page wall):

```js
  // Workpad opens unsigned for browser-local drawing. Its shared-board APIs verify the session.
  const visit=(req.headers['sec-fetch-dest']??(req.headers.accept?.includes('text/html')?'document':''))==='document';
  if(!visit||!APP.test(path)||path==='/app/workpad'||await readSession(req))return false;
  send(res,303,{location:'/login?next='+encodeURIComponent(req.url.length<=4000?req.url:HOME)});
```

Spring's POST routes outside `/api/` and `/admin` (read from `@PostMapping` in `src/main/java/dev/litreview/web/*.java`):

```
/agent/ask  /agent/remove  /app/add-papers  /imports/{extract,publishers,reparse,resolve,retry}
/library/{add,remove}  /reports/create  /reviews/{create,screen}  /routines/{create,run,toggle}
/save  /search/history/{clear,remove}  /account/{mode}
```

`/account/{mode}` is the legacy Spring session login (`ScientificReviewController.java:60`), **not** the gateway's sign-in. Leave it out of the gate unless step 1 below shows otherwise.

`platform/auth.test.mjs:213-218` is the only place 401 is asserted, and only for `/api/` paths:

```js
  for(const path of ['/api/notes','/api/papers','/api/agent/sessions','/api/usage/gemini','/api/v1/design','/api/notes/','/api/%6eotes','/api//notes','/api/orgs']){
    const r=await visit(base,path);
    assert.equal(r.status,401,path);
    assert.match(r.headers.get('content-type'),/application\/json/,path);
  }
```

## Conventions to match

- The gateway is dense, one-statement-per-line ESM with no spaces after keywords. Match it. Do not reformat existing lines.
- Tests use `node:test` and a real gateway started on a spare port (`start(directory)` helper in `platform/shared-boards.test.mjs`, `visit(base,path,cookie)` in `auth.test.mjs`). Add to those; do not invent a harness.
- Exemplar for a route that answers 401 with a JSON body: the `privateApi` branch above. Reuse `json(res,401,{error:'Sign in to use this API.'})`.

## Scope

**In scope:** `platform/auth.mjs`, `platform/auth.test.mjs`.

**Out of scope — do not touch:** `platform/same-site.mjs` (the Origin check is correct and must keep returning 403 before 401), `platform/session.mjs`, any Spring Java, any template. Do not add a CSRF token. Do not change `/app/workpad` (it is deliberately open: the comment above `visit` says so) or `/api/auth`, `/api/shared` (the `OPEN` set).

## Steps

1. **Find who posts these forms without a session, before gating them.** Run:
   ```bash
   grep -rnE "/library/add|/library/remove|/reports/create|/reviews/(create|screen)|/routines/|/agent/(ask|remove)|/imports/|'/save'|\"/save\"|/search/history|/app/add-papers" tools platform .github tests --include='*.py' --include='*.mjs' --include='*.cjs' --include='*.yml' --include='*.java' | grep -v '^platform/auth.mjs'
   ```
   Every hit is a caller that will start getting 401. For each, decide: it already sends a session (fine), or it is a CI/regression harness that must sign in first (update it in this plan and say so in the report). **If a CI job posts these routes unauthenticated, STOP and report which job** — do not silently weaken the gate to keep it green.

2. **Gate the writes.** Add one constant beside `APP` that names every non-`/api/` Spring write prefix, and extend the write gate to it. Sketch (match the file's style):
   ```js
   const FORM_WRITE=/^\/(?:agent\/(?:ask|remove)|library\/(?:add|remove)|reports\/create|reviews\/(?:create|screen)|routines\/(?:create|run|toggle)|imports\/(?:extract|publishers|reparse|resolve|retry)|app\/add-papers|save|search\/history\/(?:clear|remove))$/;
   ```
   and make the condition `(privateApi||adminWrite||formWrite)` where `formWrite=req.method==='POST'&&FORM_WRITE.test(path)&&!crossSite(req)`. Keep the `!crossSite(req)` term: a foreign-origin write must still get the gateway's 403, not a 401.
   - *Verify:* `curl -s -o /dev/null -w '%{http_code}' -X POST localhost:18080/library/add` → `401`; the same with `-H 'Origin: https://evil.example'` → `403`.

3. **Stop keying the page wall on the Accept header.** A signed-out GET of an `APP` path should redirect to `/login` whether or not the client says it wants HTML. Replace the `visit` test so that any `GET` on an `APP` path without a session is redirected, except the explicit open paths. Keep `/app/workpad`. Do **not** redirect asset requests: `APP` only matches page prefixes, and static files (`/app.css`, `/shell.js`, `/icons.svg`) are not under `/app/`, but confirm that with the tests in step 5.
   - *Verify:* `curl -s -o /dev/null -w '%{http_code}' localhost:18080/workspace` → `303`; `localhost:18080/app/workpad` → `200`; `localhost:18080/login` → `200`; `localhost:18080/app.css` → `200`.

4. **Close the `/reports` and `/reviews` read gap.** `IDENTITY` lists them (the gateway forwards the user id for them) but `APP` does not, so they are neither walled nor 401'd. Add them to `APP`. `GET /reports/{id}/download` is the route that matters.
   - *Verify:* signed-out `GET /reports/x/download` → `303`.

5. **Tests.** In `platform/auth.test.mjs`, beside the existing 401 loop (`:213`), add:
   - a loop over one representative path per `FORM_WRITE` entry asserting `POST` → `401` signed out and → not 401 signed in (use the signed-in cookie `c` the surrounding tests already build);
   - a `POST` with a foreign `Origin` asserting `403`, not `401`;
   - `GET /workspace`, `/reports/x/download` with `accept:'*/*'` and no cookie asserting `303` and a `location` starting `/login`;
   - `/app/workpad`, `/login`, `/app.css` still `200` signed out.
   Follow the failure-message style of the existing loop (`assert.equal(r.status,401,path)`).

## Done criteria (all must hold)

```bash
node --test platform/auth.test.mjs platform/shared-boards.test.mjs     # all pass, count >= previous + the new cases
node platform/check.mjs --write --check-limit                           # against a running stack; still passes
# against a gateway started with: PORT=18080 node --import ./platform/auth.mjs platform/server.mjs
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:18080/library/add          # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: https://evil.example' localhost:18080/library/add   # 403
curl -s -o /dev/null -w '%{http_code}\n' localhost:18080/workspace                    # 303
curl -s -o /dev/null -w '%{http_code}\n' localhost:18080/app/workpad                  # 200
```

## Maintenance note

Every new Spring `@PostMapping` outside `/api/` is silently ungated unless it is added to `FORM_WRITE`. That is the design flaw: an allowlist that must be kept in step. If step 1 shows few enough callers, prefer inverting it — gate every non-`GET` request except an explicit `OPEN_WRITE` set — and say so in the report. Add a test that fails when a `@PostMapping` path in the Java sources is neither in `FORM_WRITE` nor an `/api/` or `/admin` route; reading the Java files from the test is acceptable.

## Stop and report instead of improvising if

- any CI job or tool in step 1 posts these routes without a session;
- gating `/reports` or `/reviews` makes a signed-in page request redirect (it means `readSession` is not seeing the cookie for that path);
- `/app.css`, `/shell.js` or another static asset starts redirecting after step 3.

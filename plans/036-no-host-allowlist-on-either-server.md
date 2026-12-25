# 036 — Neither server checks the Host header, so a web page may be able to reach them

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 2 · **Effort:** M · **Risk:** medium · **Confidence:** MEDIUM — **not reproduced**
- **Audit finding:** 20

## Why this matters, and what is uncertain

**Read this section before the rest.** This is the only plan in the set whose premise has
not been demonstrated. The audit rated it MEDIUM and did not reproduce it. Step 1 is
therefore not a formality: if it fails, the right outcome is to close this plan, not to
harden anything.

Both servers decide "is this request from this site?" by comparing the browser's `Origin`
against the `Host` header — and never check that `Host` is a name they answer to.

`platform/server.mjs:69-72`:

```js
if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin){
  let sameSite=false;
  try{sameSite=new URL(req.headers.origin).host===req.headers.host}catch{}
  if(!sameSite)return json(res,403,{error:'Cross-site request blocked'});
}
```

`web/SecurityHeaders.java:27-29` does the same thing:

```java
String origin=req.getHeader("Origin");
if(origin==null||java.util.List.of("GET","HEAD","OPTIONS").contains(req.getMethod()))return false;
try{return !java.util.Objects.equals(java.net.URI.create(origin).getAuthority(),req.getHeader("Host"));}
```

Both are comparing two values the attacker's page controls together. A page at
`http://evil.test:8080` whose DNS name has been re-pointed to `127.0.0.1` sends
`Origin: http://evil.test:8080` and `Host: evil.test:8080`. They match, so the check passes
— the request is "same-site" with respect to a site that is not this one. That is the
classic DNS-rebinding shape, and the usual defence is an allow-list of names the server will
answer to, which neither server has.

### Two things that narrow it, and one that does not

Narrowing it:

- **Reads are unchecked anyway.** Both exempt `GET`/`HEAD`/`OPTIONS`, so this is not the only thing standing between a page and reading the library — for reads, a rebinding attacker does not need to defeat anything. The Origin check only ever guarded writes.
- **Everything binds loopback.** The gateway defaults to `127.0.0.1` (`platform/server.mjs:123`, `process.env.BIND||'127.0.0.1'`), and as of the plan-007 change the Spring app pins `server.address=127.0.0.1`. So the attacker must be a page in a browser *on the user's machine*; nothing is reachable from the network.

Not narrowing it:

- Loopback binding is **not** a defence against rebinding. The whole technique exists to make a browser on the machine issue the request for you. "It only listens on localhost" is the condition under which rebinding is interesting, not a mitigation.

What an attacker would get, if it works: writes to the notes, library and agent APIs, in the
session of whoever is signed in at the gateway — and the Spring port trusts
`X-Syntheos-User`, so reaching it directly means choosing who to be.

## Scope

**In scope:** `platform/server.mjs` (the request entry at `handle`), and
`src/main/java/dev/litreview/web/SecurityHeaders.java`. A contract check in
`tools/check-web-contracts.cjs`, which already asserts on both files' cross-site logic.

**Out of scope:**
- The Origin check itself. It is correct for what it does; this plan adds a check beside it, it does not replace it.
- Authentication, CSRF tokens, `SameSite` cookie policy. All reasonable, all larger, none of them this.
- The `X-Syntheos-User` trust model (plan 007 and the loopback bind cover it).
- The OCR relay and the worker proxy beyond the shared entry point.

## Steps

### 1. Reproduce it, or close the plan

Nothing else in this plan should be done first.

A rebinding proof needs a DNS name that resolves to a public address and then to
`127.0.0.1`. That is awkward and may well be out of reach here. **A hosts-file entry is not
a reproduction** — it proves the server answers to a name, which is step 1b below, not that
a browser can be made to do it.

So do it in two parts, and report them separately:

**1a — does the server answer to a foreign Host at all?** This is cheap and decisive in one
direction:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Host: evil.test:8080' -H 'Origin: http://evil.test:8080' \
  -H 'Content-Type: application/json' --data '{}' \
  http://127.0.0.1:8080/api/notes/blank
```

If that is refused with 403, the premise is already wrong somewhere and the plan should
stop. If it is accepted (any non-403 — 400, 401, 200 all count; the point is the cross-site
gate did not fire), the server treats an arbitrary Host as same-site. Do the same against
the Spring port directly.

**1b — can a browser be made to send it?** Only this establishes the finding. If it cannot
be arranged safely and without reaching outside the machine, **say so and report the plan as
confirmed-in-part**: the server accepts a foreign Host (1a), but whether a browser can be
induced to send one here was not shown.

Do not describe 1a alone as a reproduction. The difference between "the server does not
check" and "an attacker can exploit it" is the whole MEDIUM rating.

### 2. Decide what the allow-list contains

This is the part that breaks things if done carelessly, because the deployments differ:

- Local development: `localhost:8080`, `127.0.0.1:8080`, and whatever `SYNTHEOS_PORT` is set to (README-HANDOFF uses `18086` for the disposable Compose project).
- Compose: the gateway reaches core as `http://core:8081` (`compose.yaml`), so **`core:8081` is a legitimate Host** on the Spring side. A naive "only localhost" list breaks the Compose runtime, and `platform/project-check.mjs` in CI runs against `http://core:8081`.
- `platform/check.mjs` and `project-check.mjs` run with `SYNTHEOS_BASE` pointing at either.

So the list must be configurable and must include the container name. Derive it from what is
already configured — the port, `BIND`, `CORE_URL` — rather than inventing a new environment
variable if one of those will do. If a new one is needed, name it and document it in the
README's environment table.

### 3. Check Host on writes, beside the Origin check

Add the check where the Origin check already is, in both servers, so there is one place per
runtime that decides this. Refuse with the same 403 and the same message shape.

**Match the existing exemptions exactly**: a request with no `Origin` is left alone today
(curl, a tool, the gateway's own proxying), and `GET`/`HEAD`/`OPTIONS` are exempt. Changing
either of those is a behaviour change well beyond this plan and will break the Compose
checks, which proxy without an Origin.

Consider whether to check Host on reads too. It would be stronger — reads are where a
rebinding attacker gets the library — but it is a larger behaviour change and will break
anything that fetches by a name not on the list. If it is not done, **say so and say why**;
leaving reads unchecked is a decision, and the report should record it as one.

### 4. Pin it with a contract check

`tools/check-web-contracts.cjs` already has 'a write from another site is refused on both
runtimes', which greps both files for their Origin logic. Add the Host counterpart the same
way. It is a static check and runs without the stack, which is what that file is for.

### 5. Verify both deployments still work

Not optional, and not a grep:

```bash
docker compose up --build -d --wait
SYNTHEOS_BASE=http://127.0.0.1:8080 node platform/project-check.mjs --write
docker compose exec -T -e SYNTHEOS_BASE=http://core:8081 gateway node platform/project-check.mjs --write
docker compose down
```

Both must pass. The second is the one that catches a list that forgot `core:8081`.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# Both runtimes check Host against a list, not only against Origin.
# Baseline today: 3 matches in server.mjs (two at :71, one at :109), 2 in SecurityHeaders.
# Grep for the allow-list itself rather than the word, so this does not pass by accident:
grep -n 'allowedHosts\|ALLOWED_HOSTS\|<whatever you named it>' platform/server.mjs
grep -n 'allowedHosts\|ALLOWED_HOSTS\|<whatever you named it>' src/main/java/dev/litreview/web/SecurityHeaders.java

# A foreign Host on a write is refused (app running on 8080):
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Host: evil.test:8080' -H 'Origin: http://evil.test:8080' \
  -H 'Content-Type: application/json' --data '{}' http://127.0.0.1:8080/api/notes/blank   # => 403

# The real hosts still work:
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz    # => 200
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/healthz    # => 200

# A request with no Origin is still left alone:
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
  --data '{}' http://127.0.0.1:8080/api/notes/blank                        # => not 403

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
node --test platform/auth.test.mjs tools/check-web-contracts.cjs   # => 0 fail
```

The fourth check matters as much as the second: the no-Origin exemption is what the gateway's
own proxying relies on, and breaking it breaks Compose.

## Test plan

- `platform/auth.test.mjs` already starts the real gateway on a spare port and drives it. Add
  the Host cases there: a foreign Host on a write refused, a configured Host accepted, no
  Origin still left alone. That file is the right home — it is the only test that runs the
  gateway for real.
- The static contract check from step 4.
- The two Compose runs from step 5, reported as pass/fail individually.
- For the Java side, the project has no Spring context tests; `SecurityHeaders` is a plain
  `OncePerRequestFilter` and can be constructed and driven with `MockHttpServletRequest` and
  `MockHttpServletResponse`, as `NotesPrivacyTest` does for its request. Do not add
  `MockMvc` for this.

## Maintenance note

- An allow-list is the kind of change that is correct for a month and then silently breaks a new deployment. Whatever form it takes, a wrong Host must fail with a message that *names the Host it rejected* — otherwise the next person debugging a fresh environment sees an unexplained 403.
- The gateway strips `x-forwarded-host` already (`platform/server.mjs:109`). If a reverse proxy is ever put in front, Host handling has to be revisited as a whole; note that rather than designing for it now.
- Watch in review: a new deployment target (a new Compose service name, a new port) added without a corresponding allow-list entry.

## If something unexpected is true, stop

- **If step 1a shows a foreign Host is already refused**, the finding is wrong. Report what actually refuses it and close the plan — do not add a second check for something already covered.
- If step 1b cannot be arranged, do not escalate the confidence in the report. Ship the fix if 1a confirmed the server accepts any Host, but describe it as defence against an unproven path, because that is what it is.
- If an allow-list turns out to break the Compose checks in a way that cannot be fixed by adding `core:8081`, stop and report the shape: it probably means Host is load-bearing for routing somewhere this plan did not look.
- If the Spring app turns out to be reachable on a non-loopback interface in some deployment, that is plan 007's territory and a more urgent finding than this one. Report it immediately rather than continuing here.

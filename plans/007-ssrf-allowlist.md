# 007 — Validate the destination of every server-side fetch

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 1 · **Effort:** S (a) / M (b) · **Risk:** low (a) / medium (b) · **Confidence:** HIGH

## Why this matters

### (a) PDF URLs from OpenAlex are fetched with no scheme or host check

`DoiContentService.java:110-115`:

```java
work.path("locations").forEach(location->candidates.putIfAbsent(location.path("pdf_url").asText(""),location));
...
String pdfUrl=candidate.getKey();JsonNode location=candidate.getValue();
if(pdfUrl.isBlank()||!location.path("is_oa").asBoolean(false))continue;
if(attempted++>=2)break;
HttpURLConnection c=(HttpURLConnection)new URL(pdfUrl).openConnection();c.setConnectTimeout(10000);...
```

`pdfUrl` is a raw string out of third-party JSON. The guards that follow — `is_oa`, HTTP
200, a `pdf` content type, a leading `%` byte — all run **after** the request has already
been issued, so none of them prevents the fetch; they only decide whether the body is used.
That is blind SSRF: the server will issue an arbitrary GET to any http/https host,
including `http://127.0.0.1:<port>` and RFC1918 addresses. On this machine that reaches the
Python benchmark service on 8000 and the OCR server. `HttpURLConnection` also follows
redirects by default, so the destination can move again after the first hop.

Reached from `DoiContentService.java:38` on every DOI enrichment — i.e. from
`CorpusImportService.java:55` and `LibraryController.java:61`. The trigger is a user
pasting a DOI or importing a spreadsheet row; the attacker needs only to control an
OpenAlex record (a DOI they register, or a preprint server they operate). Failures are
swallowed, so it is blind but reliable.

**The correct pattern already exists in this codebase.** `WebProteinSources.java:83`:

```java
.filter(u->u.startsWith(ALPHAFOLD_FILES))
```

### (b) doi.org redirects are followed without checking where they land

`DoiService.java:47-50`:

```java
String safeDoi=new URI("https","doi.org","/"+doi,null).toASCIIString();
HttpURLConnection connection=(HttpURLConnection)new URL(safeDoi).openConnection();
connection.setInstanceFollowRedirects(true);
```

and `DoiContentService.java:80` does the same before `Jsoup.parse(c.getInputStream(), ...)`.
`HttpClients.java:12` sets `followRedirects(HttpClient.Redirect.NORMAL)` for every
`RestClient` in the app.

The *initial* host is pinned to doi.org, but the DOI's owner chooses the redirect target.
This is narrower than (a) because the JDK refuses https→http redirects, so plaintext
targets like `http://169.254.169.254` are not reachable this way — but internal **https**
services and intranet hosts are, and the redirect count is unbounded beyond the JDK default.

## Scope

**In scope:** `DoiContentService.java`, `DoiService.java`, a new
`service/OutboundUrls.java` (or similar) holding the check,
`src/test/java/dev/litreview/service/OutboundUrlsTest.java` (new).

**Out of scope:**
- `HttpClients.java`'s global redirect policy. Changing it affects every caller; see the
  maintenance note.
- `WebProteinSources` / `StructureService` — already allowlisted, leave them.
- `OcrService` and `FoldService` endpoints. These are *operator-configured*, not
  attacker-supplied; a configured localhost endpoint is the intended behaviour.
- Honouring `https_proxy`. That is the standard proxy convention, not SSRF.
- The Python service — plan 003.

## Steps

### 1. Add one place that answers "may the server fetch this?"

Create `service/OutboundUrls.java`. Keep it small, static, and dependency-free so it is
trivially unit-testable in the house style:

```java
/** Whether the server may fetch a URL that came from third-party data. */
public final class OutboundUrls {
    private OutboundUrls(){}
    /** Throws IllegalArgumentException naming the reason when raw must not be fetched. */
    public static URL checked(String raw) throws IllegalArgumentException { ... }
    /** False rather than throwing, for filter() call sites. */
    public static boolean allowed(String raw) { ... }
}
```

`checked` must reject, each with a distinct message:
- any scheme other than `https` or `http` (so `file:`, `jar:`, `gopher:` are out),
- a host that is a literal IP in a private, loopback, link-local, multicast or
  unspecified range — test with `InetAddress.getByName(host)` and the
  `isLoopbackAddress()` / `isSiteLocalAddress()` / `isLinkLocalAddress()` /
  `isAnyLocalAddress()` / `isMulticastAddress()` predicates,
- a hostname that **resolves** to any of the above. Resolve once and reuse the result;
  do not resolve, check, then let `HttpURLConnection` resolve again — that is a TOCTOU
  window. Connect to the resolved address with the original `Host` header, or accept the
  small residual risk and say so in a comment. Prefer the simple version and the comment;
  a full pinning implementation is out of proportion here.
- `localhost` and any name ending `.localhost` or `.local`, by name, before resolution.

Allow everything else. This is a denylist of *destinations*, not an allowlist of
publishers — an allowlist would break legitimate open-access hosts constantly.

### 2. Use it on the OpenAlex PDF path

In `DoiContentService.fetchOpenAlexPdf`, filter before the loop body opens a connection:

```java
if(pdfUrl.isBlank()||!location.path("is_oa").asBoolean(false)||!OutboundUrls.allowed(pdfUrl))continue;
```

Log a skipped URL at WARNING with the host only — never the full URL, which may carry a
token in a query string.

### 3. Bound the doi.org redirect chain

For (b), prefer the narrow fix over the ambitious one. Disable automatic redirects on the
two `HttpURLConnection` sites and follow them manually, at most 5 hops, calling
`OutboundUrls.checked` on each `Location` before following it.

If manual redirect handling turns out to break publisher metadata retrieval — it may;
publisher DOI resolution genuinely depends on multi-hop redirects — **stop and report**
rather than loosening the check. A partial fix on (a) alone is worth shipping; a broken
DOI lookup is not.

### 4. Leave a note where the risk now lives

Add a comment at `HttpClients.java:12` recording that the shared `RestClient` still follows
redirects globally and that this plan deliberately did not change it, so the next reader
does not assume the whole app is covered.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# The fetch is guarded before the connection opens:
grep -n 'OutboundUrls' src/main/java/dev/litreview/service/DoiContentService.java  # => at least 1
awk '/OutboundUrls.allowed/{g=NR} /new URL\(pdfUrl\).openConnection/{print "guard line "g", connect line "NR; exit}' \
  src/main/java/dev/litreview/service/DoiContentService.java
# the guard line number must be SMALLER than the connect line number

./mvnw -B test 2>&1 | grep "Tests run:"     # => 0 failures, count = 26 + new tests
python3 tools/run_regressions.py; echo $?    # => 0
```

The behavioural assertion is the unit test in the test plan — specifically that
`OutboundUrls.allowed("http://127.0.0.1:8000/x.pdf")` is `false`.

## Test plan

Write `src/test/java/dev/litreview/service/OutboundUrlsTest.java`, following the house
pattern — read `src/test/java/dev/litreview/service/HostedVideoTest.java` first; it is the
closest existing model (pure string-in / decision-out over a static method, 20 lines, no
I/O). Plain JUnit 5, static `Assertions.*`, package-private, sentence-style method names,
compressed formatting, **no mock library**.

Must-reject cases: `http://127.0.0.1:8000/a.pdf`, `http://localhost/a.pdf`,
`https://localhost:8443/a.pdf`, `http://[::1]/a.pdf`, `http://169.254.169.254/latest/meta-data/`,
`http://10.0.0.5/a.pdf`, `http://192.168.1.1/a.pdf`, `http://172.16.0.1/a.pdf`,
`file:///etc/passwd`, `jar:file:///x!/y`, `http://0.0.0.0/`, and a bare `not a url`.

Must-allow cases: `https://www.nature.com/articles/x.pdf`,
`https://europepmc.org/articles/PMC123?pdf=render`, `http://example.org/a.pdf`.

Add one case asserting the rejection *message* names the reason, because step 2 logs it.

Do **not** write a test that performs DNS resolution of an attacker-controlled name — it
would be slow and network-dependent. Test the IP-literal predicates directly and note in
a comment that the resolve-then-check path is covered only by inspection.

## Maintenance note

- `OutboundUrls` is now the single answer to "may we fetch this". Any new server-side
  fetch of a URL from third-party data must go through it. There are currently three such
  paths; `ExtraSources` and `PaperSearch` call fixed API hosts and are fine today, but a
  future change that lets either follow a result-supplied URL must route through here.
- The TOCTOU gap in step 1 is real and deliberately accepted. If this app ever becomes
  multi-user or internet-facing, revisit it — at that point pinning the resolved address
  is proportionate.
- Watch in review: any `new URL(x).openConnection()` or `RestClient` call where `x` is not
  a compile-time constant or an allowlisted prefix.

## If something unexpected is true, stop

- If an existing regression check fails because it fetches a loopback URL as part of its
  fixture setup, do not weaken `OutboundUrls` — give the check a bypass through a
  package-private overload, and say so in the report.
- If step 3's manual redirect handling breaks DOI metadata retrieval, ship step 2 alone
  and report step 3 as blocked.
- If any currently-working open-access host is rejected by the new check, report the host.
  The check is supposed to reject destinations, not publishers; a false positive means
  the predicate list is wrong.

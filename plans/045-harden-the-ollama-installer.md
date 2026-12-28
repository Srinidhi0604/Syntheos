# Plan 045 — The Ollama installer must refuse hostile archive entries and verify what it downloads

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** M. **Risk of the fix:** low. **Depends on:** nothing.
- **Severity:** medium. The URL is pinned, HTTPS and version-pinned (`v0.40.21`), so exploiting this needs control of the release asset or the TLS channel. But the failure mode is arbitrary file write plus execution of the result, and the integrity check that exists proves nothing about authenticity. Confirmed by reading; not executed (it downloads 1.7 GB).

## Why this matters

`tools/install_ollama_runtime.py` (34 lines) fetches `ollama-windows-amd64.zip` by HTTP range requests, parses the zip's central directory itself, and writes each entry under `tools/ollama/`. Three separate weaknesses:

1. **Zip-slip.** The entry name comes straight from the archive and is joined onto the target with no containment check. `Path('tools/ollama')/'../../x'` escapes; `Path('tools/ollama')/'/etc/x'` (or `C:\x`) *returns the absolute path*, so the write lands anywhere the user can write.
2. **No authenticity.** The only integrity check is `zlib.crc32(data)==crc`, where `crc` was read from the same archive. CRC32 detects corruption, not tampering.
3. **A trusted cache.** `tools/ollama/zip-central.bin` is reused on every later run with no tie to the pinned URL or version, so anything that can write that one file dictates every name, offset and CRC of the next install. This makes (1) persistent.

`tools/setup-local.ps1` line 4 runs the installer and lines 12 and 15 then execute `tools\ollama\ollama.exe`. The installer itself executes nothing it downloads; the next script does.

## Current state (read in full; the file is 34 lines)

`tools/install_ollama_runtime.py`, key lines:

```python
 3  BASE='https://github.com/ollama/ollama/releases/download/v0.40.21/ollama-windows-amd64.zip'
 5  central_path=Path('tools/ollama/zip-central.bin')
 6  if not central_path.exists():
 7   size=1742541101
 ...
11   central_path.write_bytes(r.read())
12  central=central_path.read_bytes();items=[];p=0
13  while central[p:p+4]==b'PK\x01\x02':
14   f=struct.unpack('<4s6H3L5H2L',central[p:p+46]);n,x,c=f[10:13];name=central[p+46:p+46+n].decode();p+=46+n+x+c
15   if not name.endswith('/') and '/cuda_' not in name:items.append((name,f[8],f[7],f[16],f[4]))
...
26  def install(item):
27   name,size,crc,offset,method=item;out=Path('tools/ollama')/name
28   if out.exists() and zlib.crc32(out.read_bytes())==crc:return name
29   head=get(offset,offset+29); ... data=zlib.decompress(raw,-15) if method==8 else raw
30   if zlib.crc32(data)!=crc:raise IOError('CRC mismatch '+name)
31   out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data);return name
```

The whole script runs at import time (no `if __name__=='__main__'`, no functions for the parsing). **That means it cannot be unit-tested as it stands**; step 1 fixes that.

There is no test for it: `ls tests` shows none, and `grep -rn install_ollama .github tools tests README.md` finds only `setup-local.ps1:4`.

## Conventions to match

- This script uses one-space indentation and no blank lines, a deliberate compact style. Keep it, but a new helper may use normal spacing.
- Python tests live in `tests/`, run with `python -m pytest -q` (`pytest.ini`: `pythonpath = .`, `testpaths = tests`). Exemplar for an offline test with a monkeypatched network: `tests/test_compute_pipeline.py` (replaces `requests.post`). Use `monkeypatch`; **a test must never touch the network**.
- Lint is `ruff check .` (`ruff.toml`). New code must pass.

## Scope

**In scope:** `tools/install_ollama_runtime.py`, a new `tests/test_install_ollama_runtime.py`.

**Out of scope — do not touch:** `tools/setup-local.ps1` (mention in the report that it should call the verified path, but do not edit it here), `tools/start-local.ps1`, `tools/activate_local_model.py`. Do **not** run the installer; it downloads 1.7 GB.

## Steps

1. **Make it importable.** Wrap the top-level work in functions and put the entry under `if __name__=='__main__':`. Extract the pure parts so they can be tested offline: `parse_central_directory(central: bytes) -> list[tuple]` and `safe_target(root: Path, name: str) -> Path`. Keep behaviour identical for valid input.
   - *Verify:* `python -c "import tools.install_ollama_runtime"` must not start any network call (run it with the network blocked or watch that it returns immediately).

2. **Contain every write.** `safe_target(root, name)` must reject, by raising `ValueError`: an empty name; a name that is absolute on either path flavour (`PurePosixPath(name).is_absolute()`, `PureWindowsPath(name).is_absolute()` or has a drive/anchor); any `..` component; a NUL byte; and any result whose `.resolve()` is not inside `root.resolve()` (`is_relative_to`). Call it for every entry **before** any network fetch for that entry. A rejected entry aborts the whole install with a message naming the entry; it is never silently skipped.
   - *Verify:* the tests in step 5.

3. **Pin the whole asset, not just each file.** Add a constant `ASSET_SHA256` for `ollama-windows-amd64.zip` v0.40.21. **Do not invent a digest.** Obtain it from the release's published checksums (`https://github.com/ollama/ollama/releases/download/v0.40.21/` — look for `sha256sum.txt`) and record in the plan report exactly where you read it. A ranged install cannot hash the whole archive without downloading it; therefore verify the **central directory bytes** against a pinned SHA-256 (`CENTRAL_SHA256`) instead, and only then trust the per-entry CRCs it carries. If the release publishes no checksum you can anchor to, **STOP and report** — do not substitute a digest computed from a download you did not verify against a second source.

4. **Tie the cache to the pin.** Name the cache from the pinned version and digest (for example `zip-central-v0.40.21-<first 12 hex of CENTRAL_SHA256>.bin`) and re-hash it on every read, refusing a mismatch (delete and refetch once, then fail). A stale cache from an older run must never be silently reused.

5. **Tests (`tests/test_install_ollama_runtime.py`, offline).**
   - `safe_target` accepts `ollama.exe`, `lib/ollama/ggml.dll`.
   - `safe_target` rejects `../x`, `a/../../x`, `/etc/x`, `C:\\x`, `\\\\host\\share\\x`, `a\\..\\..\\x`, `x\x00y`, and an empty string — one parametrized case each.
   - `parse_central_directory` on a hand-built central directory returns the expected tuples and skips directory entries and `/cuda_` entries (build the bytes in the test with `struct.pack`; do not ship a binary fixture).
   - A central directory containing one hostile name makes the install function raise before any fetch is attempted (monkeypatch the fetcher to fail the test if called).
   - A cache file whose digest does not match the pin is rejected.

## Done criteria

```bash
.venv/bin/python -m pytest -q tests/test_install_ollama_runtime.py     # new tests pass
.venv/bin/python -m pytest -q                                           # whole suite still passes
.venv/bin/ruff check .                                                  # clean
.venv/bin/python -c "import tools.install_ollama_runtime"               # returns at once, no network
git diff --stat                                                         # only the two in-scope files
```

## Maintenance note

Bumping the Ollama version now means updating three constants together (`BASE`, `size`, `CENTRAL_SHA256`). Put them in one block with a comment saying so. The Windows-only asset name is hard-coded; this plan does not generalise it.

## Stop and report instead of improvising if

- you cannot find a published checksum to anchor `CENTRAL_SHA256` to (step 3);
- the real central directory contains an entry `safe_target` rejects — that means the legitimate archive has a name this rule forbids, and the rule needs a human decision;
- making the file importable changes the install's output for the real archive. Compare the list of `(name,size,crc)` before and after on the cached central directory; they must be identical.

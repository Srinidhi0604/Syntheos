# Plan 048 — A structure that failed sequence alignment must not report every residue as matched

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk of the fix:** low. **Depends on:** nothing.
- **Severity, re-graded after reading the consumers:** LOW to MEDIUM. The first audit read this as "a wrong residue can be shown for a mutation site". That is **not** right: `MutationEvidence` already discloses it (`MutationEvidence.java:96`: "Mapped by the structure's own residue numbering; the canonical sequence was not aligned to this file", and `:100`: "so the numbering may also differ"). What is wrong is only the **count**: the same response says the sequence was not aligned *and* that every observed residue matched.

## Why this matters

`StructureComparisonService.java:189-190` prints the mapping as `method + " (" + matched + "/" + observed + " residues matched)"`. For a structure where alignment failed that renders as `pdb-residue-number (sequence not aligned) (312/312 residues matched)`. A reader sees "not aligned" and "100% matched" in one line, so they cannot tell whether to trust the residue numbering. The same `matched` field is returned by the API.

## Current state

`AlphaFoldService.java:780-820` (`parsePdb`). The alignment decision:

```java
        Integer offset=null;int matched=0;String method="pdb-residue-number (sequence not aligned)";
        ...
        if(offset==null){
            method="pdb-residue-number (sequence not aligned)";
            matched=0;
        }
```

then the residue loop:

```java
        for(RawResidue r:ordered){
            Integer seqIndex=null;
            if(!seq.isEmpty()&&offset!=null)seqIndex=indexOf(r,seq,offset,true);
            else{
                int n=intOrMin(r.resi);if(n!=Integer.MIN_VALUE&&n>0)seqIndex=n;
                matched++;
            }
            if(!seq.isEmpty()&&seqIndex==null)unmapped.add(...);
```

The `else` branch is the disclosed fallback (use the PDB residue number as the sequence index). It is the right fallback. The defect is `matched++` inside it: it undoes the explicit `matched=0` three lines earlier, so an unaligned structure reports `matched == observed`.

The note already tells the truth (`:822-824`): "Residue mapping used PDB numbering; the full UniProt sequence was not available or did not align confidently."

Test coverage today: `AlphaFoldServiceTest.java:121` asserts the aligned method string and `:144` asserts `matched == 10` for an aligned structure. **No test covers the unaligned case.**

## Conventions to match

- This file is written in a deliberately compact Java style (no spaces after keywords, one-line `if` bodies). Match it exactly; do not reformat.
- Tests: JUnit 5 in `AlphaFoldServiceTest.java`, with `FakeSources` and the cache `@TempDir`; read the aligned-case test near `:121-144` and mirror its setup.

## Scope

**In scope:** `src/main/java/dev/litreview/service/AlphaFoldService.java` (the `parsePdb` residue loop), `src/test/java/dev/litreview/service/AlphaFoldServiceTest.java`.

**Out of scope — do not touch:** the fallback numbering itself (keep `seqIndex = PDB residue number`), `MutationEvidence.java`, `StructureComparisonService.java`, the `Mapping` record shape, any JSON field name. Do not make unaligned residues `unmapped`: with no alignment, "unmapped" would claim a failure the fallback deliberately does not make.

## Steps

1. **Stop counting the fallback as a match.** In the residue loop's `else` branch, increment `matched` only when the alignment succeeded or when there is no sequence to align against at all? Decide from the code: when `seq` is empty there is nothing to match against and `matched` has always been the observed count — **check `git log -S"matched++" -- src/main/java/dev/litreview/service/AlphaFoldService.java` and the aligned test before changing that case.** The minimal change is: do not `matched++` when `!seq.isEmpty() && offset==null`.
   - *Verify:* the new test in step 2.

2. **Test the unaligned case (and pin the others).** Build a PDB whose residue letters do not match the supplied sequence (so no offset reaches the 80% threshold and the weaker `count>0` fallback also finds nothing) and assert: `method` contains `"not aligned"`, `matched == 0`, `observed > 0`, `unmapped` is empty, and `residues` still carry `sequenceIndex` equal to the PDB numbers (the disclosed fallback is unchanged). Keep the existing aligned test unchanged and passing.

3. **Check the rendering.** `StructureComparisonService.java:190` will now print `(0/N residues matched)` for such a structure. Read `StructureComparisonServiceTest` and confirm no assertion expects the old string; if one does, **STOP and report** rather than editing it.

## Done criteria

```bash
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test -Dtest=AlphaFoldServiceTest,StructureComparisonServiceTest   # pass
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test                                                          # 215 + new, all pass
git diff --stat   # only the two in-scope files
```

## Maintenance note

`matched` and `method` are two descriptions of one fact. If a third alignment strategy is ever added, set both in the same branch and cover it with a test that asserts they agree (`method` contains "not aligned" iff `matched == 0`).

## Stop and report instead of improvising if

- the `seq.isEmpty()` case turns out to depend on `matched == observed` somewhere (grep `matched()` — currently only `StructureComparisonService.java:190` reads it, which is the reason this plan is small);
- an existing test asserts the old count for an unaligned structure.

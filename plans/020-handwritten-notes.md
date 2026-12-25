# Handwritten notes, and a Tools section that explains itself

- **Status:** agreed on 2026-12-25, not started. Only the verdict rules below still need a yes. Written against `main` at `5b1c7a1`.
- **Needed by:** the hackathon demo on the night of 2026-12-26.
- **For whoever builds this:** the plan is complete on its own. Read it, then start at "Order of work".

## Result
A researcher uploads handwritten pages and corrects the text beside the original. The notes become an `.md` file with two one-click buttons, **Send to agent** and **Download .md**, and can also go to the Workpad. The agent's report ends with a verdict on the hypothesis. Every item in the Tools section says what it does.

## Rules for this work
- Touch only this feature and the Tools section. Every other feature keeps its behaviour and its AI setup.
- **Gemini reads the pages. Agnes makes every decision after that.** Agnes does not read pages: its public price list gives no price per image, so I could not show that it would be cheap.
- The app, the handoff and any script name the model that really did each step.
- Use the app's existing design (`static/tokens.css`). No new visual style and no new dependency.
- Ask before every push. The user opens and merges the pull requests.
- Ask for each key only when it is needed. The user types it into a terminal, never into the chat.

## Part 1: Handwritten notes (`/app/notes`)
1. **Upload** JPG, PNG, PDF or Word (.docx), up to 20 pages and 40 MB. Reading runs in the background, and a failed read can be retried. HEIC and `.doc` files get a clear message saying what to use instead.
2. **Read** the whole file in one Gemini request (`gemini-3.8-flash`, free tier). It returns Markdown page by page, plus the key parts: hypotheses, proteins, variants, sequences and planned tests.
   - Unclear words are marked `[unclear]`, never guessed.
   - Each key part must match the notes word for word, or it is dropped.
   - If the free limit runs out, the page says so and the researcher can type or paste the text.
3. **Review** with the original page on the left, and the editable text and key parts on the right. The buttons in step 4 stay off until the researcher confirms. Editing the text checks the key parts again.
4. **Use it.** The researcher picks one hypothesis.
   - **Send to agent:** one click starts a run on that hypothesis, with the `.md` attached as background.
   - **Download .md:** the same file, with the key parts at the top. The agent's attach button also accepts `.md`.
   - **Check on Workpad:** fills in the Workpad text so its existing checks run. The Workpad already links on to Protein Lab and the benchmarks, so notes do not go there directly.
5. **Agnes runs the research:** it plans the searches, screens the papers, writes the report and judges each paper for the verdict. Notes guide the work but are never evidence: they stay out of the library and cannot be cited.
6. **Private to the person signed in.** Notes, and agent runs started from them, show only for the email that made them. Sign-in accepts any password, so typing the same email opens them.
7. **Delete is hold-to-confirm.** Holding for 1.5 seconds fills the button with red, and letting go early drains it. It works by touch, mouse and keyboard (hold Enter or Space). It removes the photos, text and key parts for good. Finished reports stay, without the attached notes.

## How the verdict works
- Agnes reads each included paper and says whether it **supports**, **contradicts** or **does not address** the hypothesis, with an exact quote.
- The app checks that the quote is really in the paper. If it is not, that paper does not count.
- **Fixed rules, not the AI, then pick the verdict**, so the same findings always give the same answer:
  - **Supported:** at least two papers support it and none contradict it.
  - **Contradicted:** at least two papers contradict it and none support it.
  - **Mixed:** at least one paper on each side.
  - **Not enough evidence:** anything else, including one paper alone or none.
- The report shows the verdict, the counts and every quote with its paper, and says "for researcher review". It judges the papers found, not whether the hypothesis is true.

## Part 2: Clearer Tools section
8. Sidebar names, each with a one-line description:
   - **Read handwritten notes:** turn photos or scans into text you can use
   - **Add papers:** by DOI, PDF, reference list or spreadsheet
   - **Compare papers:** findings and gaps side by side, with CSV export
   - **Scheduled searches:** repeat a search daily or weekly (was "Routines")
9. Batch import and DOI & PDF ingestion become one **Add papers** page with one drop box. `.bib` is labelled "Reference list from Zotero, Mendeley or EndNote". The repair buttons move under "Fix missing details".
10. **Team & usage** moves to the bottom of the sidebar. The public website also says "Scheduled searches". Old addresses (`/imports`, `/ingest`, `/routines`, `/solutions/routines`) keep working.
11. The New page's shortcuts become a short "What you can do here" list covering every tool.

## Where the code goes
- **Notes:** new `NotesController`, `NotesService` and `NoteReader` (the Gemini call), `templates/notes.html`, `static/notes.js` and `notes.css`. Save each note as files in `data/notes/<id>/` through `JsonStore`. Git already ignores that folder.
- **Pages:** draw PDF pages with PDFBox, which is already installed. Word files show their embedded pictures. Serve images from `/api/notes/...`, because the page security rules block other sources.
- **Errors:** add `NotesController` to the list in `ApiErrors`, so the page can show why something failed.
- **Gemini request:** check Google's current document-processing docs first. They now show an `interactions` endpoint that takes the file and a key header.
- **Agnes only for these runs:** a run works on one thread (`research-run`), and everything asks `AiProvider.resolve()` for its model. Add a per-thread override there and set it for runs, regenerations and gap searches that came from notes. `AgnesScreen` has its own threads and settings; leave it alone.
- **Run data:** `AgentSession` gains `owner`, `notes` and `verdict`, all with defaults. Pass the notes to `ResearchAgent.plan` and `ReportWriter` as background data, not instructions. Check quotes with `Citations.quoteFound`.
- **Who is signed in:** `platform/auth.mjs` knows the email but does not pass it on. Send it to the app in a header, and always remove any copy that arrives from the browser. With no known email, notes ask the person to sign in.
- **Hiding runs:** apply the owner check in `AgentWorkspaceController` (`sessions` and `find`), `VisualController.session` and the lists in `WorkspaceController` / `workspace.html`.
- **Sidebar:** `fragments/app-sidebar.html` is drawn by both Java and Node, so keep to markup that `platform/pages.mjs` and `agent-pages.mjs` can handle. Also update `navigation.mjs`, `MarketingController` and `shell.js`.

## Keys
- **Gemini, free:** needed first, to read anything. Setting `SYNTHEOS_NOTES_GEMINI_KEY`, saved in `data/notes-gemini-key.dpapi`.
- **Agnes:** needed for Send to agent and the verdict. Setting `SYNTHEOS_NOTES_AGNES_KEY`, saved in `data/notes-agnes-key.dpapi`. If it is empty, use the app's own `AGNES_API_KEY` when there is one.
- **The benchmark ranking** needs `AGNES_API_KEY`, as it does today. That is separate from this feature.
- `start-platform.ps1` loads the two new files, and `compose.yaml` passes both settings to `core` only. Without a key, the button is off and says why.
- To save a key, in a normal PowerShell window in the project folder: `Read-Host -AsSecureString "Key" | ConvertFrom-SecureString | Set-Content data\notes-gemini-key.dpapi`
- Saved keys open only for the same Windows user on the same PC. A different demo laptop needs them typed in again.

## Order of work
1. Start Docker Desktop, back up `data/`, and create `feature/handwritten-notes` from `main`. An older build may refuse to open the data once the new run fields are saved.
2. Ask for the Gemini key. Prove that one real page reads well before building anything else.
3. Build upload, reading, review, download and delete.
4. Pass on the signed-in email and make notes and their runs private.
5. Ask for the Agnes key. Build Send to agent, then the verdict. Complete one real run and keep it as a saved example.
6. Test, write the handoff, then ask before pushing.
7. Build Part 2 on `feature/clear-tools`, test, and ask before pushing.

**If time runs out,** try hard to keep everything. If something must go, drop it in this order: merging the import pages, Word files, the "What you can do here" list. Never drop upload, review, Send to agent, Download or the new Tools names.

## Checks
- **Test pages:** public scans that come with a published transcript, plus generated pages with known protein names and variants. Generated pages are easier than real handwriting, so report the two results separately.
- **Optional:** write a half-page of demo text (p53, R175H) for the user to copy by hand and photograph.
- **Java tests:** file types and limits, a failed read, the word-for-word rule, all four verdicts, and one person not seeing another's notes or runs.
- **Existing checks:** the list in `README-HANDOFF.md`, including page parity. This PC has only Java 11, so run Maven in the `maven:3.9-eclipse-temurin-17` container.
- **In the real app:** start with `./tools/start-platform.ps1`. Use real clicks with animations on, at about 1204x760. Try two different emails. Remove the test notes and accounts afterwards.

## Finish
- Replace "Order of work" with a handoff: what was built, how it works, settings, limits and how to test it.
- Check this file again for private details before it is pushed.
- Mark plan 020 as done in `plans/README.md`.

## Not included
Agnes reading pages, paid or local OCR, a privacy warning on the upload page (this is a demo that will not be deployed), changes to the demo script or the Workpad's own drawing OCR, and learning a person's handwriting.

## Known limits
- Google may use free-tier uploads, and people may read them, so use only made-up notes.
- The free tier has a daily limit that Google shows only inside the account. Each document uses one request.
- The laptop needs internet for both reading and research.

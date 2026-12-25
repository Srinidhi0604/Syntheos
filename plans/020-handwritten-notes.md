# Handwritten notes, and a Tools section that explains itself

- **Status:** built on 2026-12-25 against `main` at `5b1c7a1`. Part 1 is on `feature/handwritten-notes`, Part 2 on `feature/clear-tools`.
- **Needed by:** the hackathon demo on the night of 2026-12-26.
- **For whoever picks this up:** start at "Handoff". It lists where the build differs from the plan.

## Result
A researcher uploads handwritten pages and corrects the text beside the original. The notes become an `.md` file with two one-click buttons, **Send to agent** and **Download .md**, and can also go to the Workpad. The agent's report ends with a verdict on the hypothesis. Every item in the Tools section says what it does.

## Rules for this work
- Touch only this feature and the Tools section. Every other feature keeps its behaviour and its AI setup.
- **Gemini reads the pages. Agnes makes every decision after that.** Agnes does not read pages: its public price list gives no price per image, so I could not show that it would be cheap.
- The handoff and any script name the model that really did each step. The app does not name the reader of a page.
- Use the app's existing design (`static/tokens.css`). No new visual style and no new dependency.
- Ask before every push. The user opens and merges the pull requests.
- Ask for each key only when it is needed. The user types it into a terminal, never into the chat.

## Part 1: Handwritten notes (`/app/notes`)
1. **Upload** JPG, PNG, PDF or Word (.docx), up to 20 pages and 40 MB. Reading runs in the background, and a failed read can be retried. HEIC and `.doc` files get a clear message saying what to use instead.
2. **Read** the whole file in one Gemini request (free tier, readers listed in the handoff). It returns Markdown page by page, plus the key parts: hypotheses, proteins, variants, sequences and planned tests.
   - Unclear words are marked `[unclear]`, never guessed.
   - Each key part must match the notes word for word, or it is dropped.
   - If the free limit runs out, the page says when it continues and the researcher can type or paste the text.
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

## Checks
- **Test pages:** public scans that come with a published transcript, plus generated pages with known protein names and variants. Generated pages are easier than real handwriting, so report the two results separately.
- **Optional:** write a half-page of demo text (p53, R175H) for the user to copy by hand and photograph.
- **Java tests:** file types and limits, a failed read, the word-for-word rule, all four verdicts, and one person not seeing another's notes or runs.
- **Existing checks:** the list in `README-HANDOFF.md`, including page parity. This PC has only Java 11, so run Maven in the `maven:3.9-eclipse-temurin-17` container.
- **In the real app:** start with `./tools/start-platform.ps1`. Use real clicks with animations on, at about 1204x760. Try two different emails. Remove the test notes and accounts afterwards.

## Handoff

### What was built
- **Notes page (`/app/notes`)**, exactly the seven steps of Part 1. The hypothesis verdict is an extra fifth step of a run that came from notes, shown on the agent page, in the printable report and in the Markdown download.
- **Clearer Tools section**, Part 2, on its own branch `feature/clear-tools`, which sits on top of this one.

### Changed from the plan
- **No reading counts and no reader names in the app.** The page never says how many readings are left or which model read a page. The verdict still names the model that judged the papers.
- **Four readers instead of one.** The free tier is small and often busy, so one model alone would fail a live demo. See the next section.

### How it stretches a small free limit
- **One request for a whole document**, up to 20 pages. Blank pages are dropped first. If every page is blank, nothing is sent.
- **The same pages are never read twice.** The app recognises files by their content, for the same person, and reuses the text at once.
- **Typed text costs nothing.** Word files and pasted text get their key parts from fixed rules, without a model.
- **Careful readers first.** `gemini-3.8-flash`, then `gemini-3.6-flash`. If the first is silent for 40 seconds, the second starts too and the first good answer wins. That can cost two requests.
- **Small readers last.** `gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite`, only when the careful ones are used up for the day or have failed twice. The page then says it was a quick reading and asks for a letter-by-letter check.
- **A used-up or busy reader is left alone** until it can answer again. When all are used up, the note waits and continues by itself after midnight Pacific time, even after a restart. The researcher can type the text meanwhile.

### How it fits together
| Part | File |
| --- | --- |
| Upload, checks on files, page pictures | `NotePages` |
| Asking Gemini, choosing and resting readers | `NoteReader`, state in `data/notes/allowance.json` |
| Word-for-word rule for key parts | `NoteParts` |
| Saving, queue, reuse, delete, `.md` | `NotesService`, one folder per note in `data/notes/<id>/` |
| Addresses and who may see what | `NotesController`, `SignedIn`, header `X-Syntheos-User` set by `platform/auth.mjs` |
| Judging papers and the fixed rules | `VerdictJudge`, called by `ResearchRun` |
| Page | `templates/notes.html`, `static/notes.js`, `static/notes.css` |

### Settings
Both are optional. See "Keys" above for how to save them. Restart with `./tools/start-platform.ps1` after saving a key.
- `SYNTHEOS_NOTES_GEMINI_KEY`: without it, pages are kept and the text can be typed.
- `SYNTHEOS_NOTES_AGNES_KEY`: without it (and without `AGNES_API_KEY`), Send to agent is off and says why.

### How to test it
1. Run the checks listed in `README-HANDOFF.md`. `NoteReaderTest`, `NotesServiceTest`, `NotesPrivacyTest`, `VerdictJudgeTest` and `ResearchRunCheck` cover this feature. None of them uses a real key.
2. In the app, sign in, upload a page, correct the text, tick "I checked this text against my notes", then try each button.
3. Sign in with a second email. The note, its run and its report must be gone, also by direct address.
4. Uploading the same file again must be instant and must not spend a reading.

### What the real readings showed
Three pages, two generated and one public scan of Darwin's 1837 notebook page. The generated pages were read twice by the careful reader. This is a small sample, not a benchmark.
| Pages | Careful reader (`gemini-3.6-flash`) | Small reader (`gemini-3.5-flash-lite`) |
| --- | --- | --- |
| Generated, easier than real handwriting | All words right both times, including a 22-letter sequence. Wrote P53 for p53 once. | Lost one letter of the sequence |
| Real handwriting (Darwin) | Mostly right. About eight words wrong and **not** marked `[unclear]`. | Skipped the text at the side |

So the review step matters: a wrong word is not always marked. The first choice, `gemini-3.8-flash`, was overloaded each time it was tried and has not been judged.

### What the real agent runs showed
Two real runs from one generated two-page note: "The R175H mutation in p53 lowers the thermal stability of its DNA-binding domain". Both are saved under the presenter's own email on the demo PC, and both end in **Not enough evidence**.
| | First run | Second run, after the first fix |
| --- | --- | --- |
| Tokens used | about 135,000 | about 117,000 |
| Search and screening | One query and keyword ranking, because Agnes ran out of answer room | Four queries and five criteria |
| Papers judged | 12, none address it | 5, none address it |
| Report | Two sections cut off, no cross-paper analysis | One of four sections damaged, everything else complete |

- **The verdict is strict, and that was right here.** The papers were available only as abstracts. None of the judged ones states that R175H lowers the melting temperature, so there was no sentence to quote.
- **Fixed after the first run:** runs from notes get the larger answer limit that the Claude path already had, and the report leaves the verdict to the rules. The first report had claimed support next to "Not enough evidence".
- **Fixed after the second run:** an empty or damaged answer is asked for once more. This is proven with a stand-in, not yet with a real run.
- **Same risk elsewhere:** the app's other Agnes features still use the small limits, because this work was not to change them. If their answers come back empty, raise the limit in `AiProvider.chat`.

## Future scope
None of this is built, and the app is not planned to be deployed.
- **Paid extra readings.** Reading is the only step with a hard daily limit, so it is the natural thing to charge for. Everyone gets a few free pages a day. A pack of extra pages costs a little more than the paid reading does, so it can never lose money per page.
- **Pay only for what helped.** A failed, blank or repeated page costs nothing, because the app already knows which pages those are.
- **Check again, only where it matters.** Offer a paid second reading by another model for sequences and variants alone, and show the letters where the two disagree. A lost letter in a sequence is the most expensive mistake.
- **Lab plan.** One shared pool of pages per lab, with the oldest notebooks read overnight at the cheaper batch price.
- **Bring your own key.** A lab with its own Gemini account uses that and pays nothing here. This is the smallest first step, since the key is already a setting.

## Not included
Agnes reading pages, paid or local OCR, a privacy warning on the upload page (this is a demo that will not be deployed), changes to the demo script or the Workpad's own drawing OCR, and learning a person's handwriting.

## Known limits
- Google may use free-tier uploads, and people may read them, so use only made-up notes.
- The free tier has a daily limit that Google shows only inside the account. Each document uses one request, or two when the first reader is slow.
- The laptop needs internet for both reading and research.

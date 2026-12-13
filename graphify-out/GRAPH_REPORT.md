# Graph Report - Syntheos-github  (2026-12-12)

## Corpus Check
- 110 files · ~320,723 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 10 file(s) not represented in the graph (top: .class 7, (none) 1, .csv 1)

## Summary
- 2844 nodes · 7652 edges · 198 communities (113 shown, 85 thin omitted)
- Extraction: 86% EXTRACTED · 14% INFERRED · 0% AMBIGUOUS · INFERRED: 1060 edges (avg confidence: 0.85)
- Token cost: 180,026 input · 0 output

## Graph Freshness
- Built from commit: `b51f16f8`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Paper
- AiProvider
- com.fasterxml.jackson.databind.ObjectMapper
- WorkspaceController
- AgentWorkspaceController.java
- Agent Workspace Front End
- Evidence Extraction
- .state
- validate_corpus.py
- Web Controllers
- DOI Lookup and Agent API
- .safe
- list
- Legal and Footer Pages
- Import and Ingest Pages
- Workspace Views
- Content Enrichment and Runtime
- Marketing Navigation Pages
- AI Provider Decisions
- Blog and Feature Posts
- Project Context Notes
- Search Results Script
- vega.min.js
- Corpus Validation Papers
- Literature Search Sources
- AI Search Solution Page
- Application Entry Point
- Agent Workspace Template
- Landing Page
- Gemini Start Script
- Maven Project
- BibService
- PdfExtractionService
- vega-lite.min.js
- sa
- vn
- kp
- WorkspaceService
- ti
- xm
- D
- LibraryController
- LiteratureSearchService
- ResearchRun
- vi
- e
- RunReport
- km
- .constructor
- sv
- sf
- qm
- library.js
- ep
- Zl
- n
- i
- c_
- u
- charts.js
- f
- zm
- ad
- iN
- Rv
- $c
- A
- r
- Sp
- add
- lt
- ba
- np
- transform
- Nt
- jx
- Ct
- s
- jk
- md
- V
- PF
- xt
- iS
- .mark
- .setModified
- ld
- Pm
- lk
- hs
- lv
- BibService
- ResearchMarkdown
- E
- ed
- za
- F
- Gg
- run_regressions.py
- .main
- Insight
- d
- Em
- wc
- yd
- Se
- _clipFinite
- xk
- m
- Oc
- cd
- kd
- Ks
- Cm
- pl
- JF
- QA
- shared-library.js
- $d
- pd
- vg
- rgb
- ko
- ht
- Zg
- Am
- cf
- gd
- hd
- jm
- Lm
- _m
- Mm
- Nm
- Pm
- qm
- Rm
- Tm
- Wm
- signal
- _clip
- sw
- Oa
- vt
- re
- install_ollama_runtime.py
- Td
- yp
- fork
- modified
- eval
- ya
- Ky
- zz
- le
- Qt
- ZF
- ResearchGap
- Bz
- bD
- va
- Ym
- Sg
- a
- Le
- _resetRenderer
- .run
- E_
- finish
- update
- subflow
- bk
- celltuple
- cross
- dr
- dw
- fi
- Vu
- hr
- WD
- iE
- Kf
- Ls
- mr
- Om
- scaleRef
- scaleType
- Pu
- i_

## God Nodes (most connected - your core abstractions)
1. `Paper` - 173 edges
2. `n()` - 136 edges
3. `e()` - 118 edges
4. `r()` - 94 edges
5. `s()` - 90 edges
6. `WorkspaceService` - 75 edges
7. `i()` - 73 edges
8. `transform()` - 71 edges
9. `ep()` - 60 edges
10. `ti()` - 60 edges

## Surprising Connections (you probably didn't know these)
- `vf()` --indirect_call--> `pe()`  [INFERRED]
  src/main/resources/static/vendor/vega-lite.min.js → src/main/resources/static/vendor/vega.min.js
- `Blog page (What's new in EvidenceLab)` --semantically_similar_to--> `closing fragment with full footer`  [INFERRED] [semantically similar]
  src/main/resources/static/blog.html → src/main/resources/templates/fragments/marketing-bottom.html
- `Privacy policy page` --semantically_similar_to--> `navigation fragment`  [INFERRED] [semantically similar]
  src/main/resources/static/privacy.html → src/main/resources/templates/fragments/marketing-nav.html
- `Team page` --semantically_similar_to--> `navigation fragment`  [INFERRED] [semantically similar]
  src/main/resources/static/team.html → src/main/resources/templates/fragments/marketing-nav.html
- `Terms of service page` --semantically_similar_to--> `navigation fragment`  [INFERRED] [semantically similar]
  src/main/resources/static/terms.html → src/main/resources/templates/fragments/marketing-nav.html

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **AI provider selection chain with usage cap** — readme_aiprovider, readme_gemini_provider, readme_openrouter_provider, readme_openai_compatible_provider, readme_aiusageguard [EXTRACTED 1.00]
- **App pages sharing the app sidebar** — src_main_resources_templates_fragments_app_sidebar_sidebar_fragment, src_main_resources_templates_workspace, src_main_resources_templates_imports, src_main_resources_templates_index [EXTRACTED 1.00]
- **Marketing pages composed from nav and bottom fragments** — src_main_resources_templates_fragments_marketing_nav_navigation_fragment, src_main_resources_templates_fragments_marketing_bottom_bottom_fragment, src_main_resources_templates_landing, src_main_resources_templates_solution, src_main_resources_templates_industry, src_main_resources_templates_public_page, src_main_resources_templates_solution_search [EXTRACTED 1.00]
- **External scholarly retrieval sources** — readme_openalex, readme_crossref, readme_europe_pmc, readme_doicontentservice, readme_literaturesearchservice [EXTRACTED 1.00]
- **Source-checked evidence and citation verification** — src_main_resources_static_blog_citation_doi_verification, src_main_resources_templates_solution_search_gemini_research_agent, src_main_resources_templates_landing_differentiators, src_main_resources_static_terms_ai_output_human_review, src_main_resources_templates_index_evidence_modal [INFERRED 0.75]
- **Source-grounding guards against unsupported model output** — readme_evidence_extraction, readme_doi_citation_check, corpus_validation_validation_scope, readme_regression_checks [INFERRED 0.85]

## Communities (198 total, 85 thin omitted)

### Community 0 - "Paper"
Cohesion: 0.09
Nodes (4): Paper, DoiService, RegressionCheck, DoiContentService

### Community 1 - "AiProvider"
Cohesion: 0.09
Nodes (10): AiProvider, AiException, Config, AiUsageGuard, Usage, SemanticDuplicateService, Candidate, PharmaTrialsController (+2 more)

### Community 2 - "com.fasterxml.jackson.databind.ObjectMapper"
Cohesion: 0.05
Nodes (4): Citations, DoiContentService, HttpClients, ZoteroImportService

### Community 5 - "Agent Workspace Front End"
Cohesion: 0.15
Nodes (46): app, appendCited(), appendMarks(), buildArtifacts(), clean(), dataTable(), download(), downloadChart() (+38 more)

### Community 6 - "Evidence Extraction"
Cohesion: 0.10
Nodes (5): CorpusImportService, Seed, LlmExtractionService, PdfExtractionService, EvidenceGuardCheck

### Community 9 - "Web Controllers"
Cohesion: 0.32
Nodes (4): MarketingController, Feature, Industry, Panel

### Community 11 - ".safe"
Cohesion: 0.07
Nodes (13): Column, ChartData, CrossPaperAnalysis, Part, Extraction, GapFinder, Result, GridBuilder (+5 more)

### Community 12 - "list"
Cohesion: 0.15
Nodes (3): RunAnalysis, Point, SourceAndChartCheck

### Community 13 - "Legal and Footer Pages"
Cohesion: 0.19
Nodes (11): Privacy policy page, Local data storage (data/workspace.json, data/pdfs), Requests to OpenAlex, doi.org and hosted AI provider, Team page, Placeholder team roster cards, Terms of service page, Third-party content licence obligations, Marketing bottom fragment (+3 more)

### Community 14 - "Import and Ingest Pages"
Cohesion: 0.18
Nodes (12): Source evidence panel dialog, App sidebar fragment, sidebar Thymeleaf fragment, Paper import template, /api/import-status endpoint, Import actions (resolve DOIs, local AI extract, publisher full text, retry), refresh() import status poller, DOI & PDF ingestion template (+4 more)

### Community 15 - "Workspace Views"
Cohesion: 0.18
Nodes (12): Solution feature page template, Feature editorial panels, Report experience (source-linked evidence brief), Routine creation form, Literature search prompt form, Research workspace template, Team & usage admin view, Research agent view (+4 more)

### Community 16 - "Content Enrichment and Runtime"
Cohesion: 0.20
Nodes (8): Elicit (elicit.com), Elicit public site and feature audit, EvidenceLab, OpenAI-compatible / Ollama endpoint, Spring Boot single-app (UI + API), Ollama, Qwen3 4B model, Third-party components notice

### Community 17 - "Marketing Navigation Pages"
Cohesion: 0.18
Nodes (11): Marketing navigation fragment, navigation fragment, site.js script (burger menu), Industry page template, Search-Collect-Review-Export process, Industry use cases search grid, Public marketing page template, Research landscapes section (+3 more)

### Community 18 - "AI Provider Decisions"
Cohesion: 0.40
Nodes (4): AiProvider, AiUsageGuard (Gemini usage cap), Gemini provider, OpenRouter provider

### Community 19 - "Blog and Feature Posts"
Cohesion: 0.24
Nodes (9): Blog page (What's new in EvidenceLab), Blog post: Imports bring your own papers, Blog post: Research agent briefs from checked sources, Blog post: Screening with recorded reasons, Blog post: Routines keep a topic up to date, Excel paper list import form, Latest releases links to blog, Research agent on Gemini 3.1 Flash-Lite (+1 more)

### Community 20 - "Project Context Notes"
Cohesion: 0.18
Nodes (9): model/Paper (venue, citedBy, openAccessUrl), EvidenceLab project context notes, Feynman/Ollama live agent test, EvidenceLab vs Elicit feature gap table, Web controllers (Marketing, Workspace, Review, Corpus, AgentWorkspace), ResearchAgentService, Reviews, reports and routines, data/workspace.json store (+1 more)

### Community 21 - "Search Results Script"
Cohesion: 0.36
Nodes (6): apply(), open(), save(), showSaved(), syncSelection(), visible()

### Community 23 - "Corpus Validation Papers"
Cohesion: 0.18
Nodes (10): Attention Is All You Need (10.48550/arXiv.1706.03762), Deep Residual Learning for Image Recognition (10.1109/CVPR.2016.90), Heterogeneous Federated Learning (10.1145/3625558), research_papers_combined.xlsx (101-paper corpus), RETRACTED: The renewable energy role in global energy transformations (10.1016/j.ref.2024.100545), Supplied paper corpus validation, Supplied-title / DOI mismatch warnings, CorpusImportService (+2 more)

### Community 24 - "Literature Search Sources"
Cohesion: 0.20
Nodes (7): Green Cybersecurity DOI correction (10.1109/access.2025.3602451), Crossref, DoiContentService, DoiService, Europe PMC, LiteratureSearchService, OpenAlex

### Community 25 - "AI Search Solution Page"
Cohesion: 0.29
Nodes (6): AI search solution page template, Data sources: OpenAlex, Crossref, DOI.org, library, uploads, AI search FAQ, Search demo with library papers table, search.js results toolbar script, Search results view

### Community 27 - "Agent Workspace Template"
Cohesion: 0.53
Nodes (6): Research agent workspace template, agentForm research composer, agent-workspace.js script, Artifact canvas pane, Research mode selector (Balanced/Deep/Fast), Saved research sessions list

### Community 28 - "Landing Page"
Cohesion: 0.50
Nodes (4): Landing page template, Feature rows demos, Hero research agent prompt, Research agent prompt form

### Community 29 - "Gemini Start Script"
Cohesion: 0.40
Nodes (4): JAVA_HOME, OPENALEX_API_KEY, OPENALEX_API_KEY_FALLBACK, start-gemini.sh script

### Community 38 - "vega-lite.min.js"
Cohesion: 0.04
Nodes (79): at(), bd, bl(), ci(), cp(), dl(), dn(), Ee() (+71 more)

### Community 39 - "sa"
Cohesion: 0.09
Nodes (58): An(), bi(), bu(), cn(), cu(), Di(), ea(), en() (+50 more)

### Community 40 - "vn"
Cohesion: 0.06
Nodes (45): bc(), bf(), br(), c(), da(), ec(), Es(), gm() (+37 more)

### Community 41 - "kp"
Cohesion: 0.05
Nodes (22): Bl, Cm, dp(), Ea, Fs(), hn(), is(), ja() (+14 more)

### Community 42 - "WorkspaceService"
Cohesion: 0.10
Nodes (8): WorkspaceState, DuplicateDecision, LibraryCollection, LibraryComment, ResearchReport, ResearchRoutine, SystematicReview, WorkspaceService

### Community 43 - "ti"
Cohesion: 0.08
Nodes (43): Ai(), ao(), bi(), ci(), co(), di(), Ei(), eo() (+35 more)

### Community 44 - "xm"
Cohesion: 0.08
Nodes (33): a(), ai(), bo(), bp(), co(), ei(), er(), _f() (+25 more)

### Community 45 - "D"
Cohesion: 0.07
Nodes (35): ad(), _C(), r(), cd(), D(), _e(), ed(), gd() (+27 more)

### Community 47 - "LiteratureSearchService"
Cohesion: 0.15
Nodes (3): ExtraSources, LiteratureSearchService, Result

### Community 48 - "ResearchRun"
Cohesion: 0.11
Nodes (10): Candidate, Criterion, Decision, Point, Step, AgentSession, PaperSearch, ResearchRun (+2 more)

### Community 49 - "vi"
Cohesion: 0.13
Nodes (27): af(), bm(), bn(), Cf(), dm(), du(), em(), Gd() (+19 more)

### Community 50 - "e"
Cohesion: 0.09
Nodes (27): bc(), bs(), ce(), e(), ee(), i(), es(), fk() (+19 more)

### Community 51 - "RunReport"
Cohesion: 0.21
Nodes (8): RunReport, Block, Grid, Item, Reference, Row, Section, ReportWriter

### Community 52 - "km"
Cohesion: 0.10
Nodes (5): Ao(), df(), ff(), Jm(), km

### Community 53 - ".constructor"
Cohesion: 0.11
Nodes (18): fi(), gn(), h(), ha(), ii(), Io(), lt(), ni() (+10 more)

### Community 54 - "sv"
Cohesion: 0.14
Nodes (5): av(), Bv(), nv(), sv, zv()

### Community 55 - "sf"
Cohesion: 0.13
Nodes (22): af(), brighter(), cf(), clamp(), darker(), df(), ef(), ff() (+14 more)

### Community 56 - "qm"
Cohesion: 0.10
Nodes (20): bm(), Em(), o(), Hm(), jm(), r(), Lm(), lw() (+12 more)

### Community 57 - "library.js"
Cohesion: 0.37
Nodes (22): action(), addDialog(), assignDialog(), bulk(), buttons(), collectionActions(), collectionDialog(), current() (+14 more)

### Community 58 - "ep"
Cohesion: 0.14
Nodes (21): ac(), cc(), dc(), dd(), i(), El(), ep(), fc() (+13 more)

### Community 59 - "Zl"
Cohesion: 0.10
Nodes (4): oc, om, op, Zl

### Community 60 - "n"
Cohesion: 0.11
Nodes (22): aa(), ec(), gi(), ia(), ic(), ih(), jh(), Kd() (+14 more)

### Community 61 - "i"
Cohesion: 0.12
Nodes (22): bh(), r(), _bins(), dc(), de(), Dh(), dz(), fc() (+14 more)

### Community 62 - "c_"
Cohesion: 0.17
Nodes (7): c_, ev(), iv(), Oy(), rv(), text(), w_()

### Community 63 - "u"
Cohesion: 0.15
Nodes (20): In(), Wn(), w(), dd(), b(), fd(), hd(), hh() (+12 more)

### Community 64 - "charts.js"
Cohesion: 0.19
Nodes (17): barSpec(), designOf(), designSpec(), forestSpec(), insightOf(), keyOf(), RATIOS, renderChart() (+9 more)

### Community 65 - "f"
Cohesion: 0.14
Nodes (18): aa(), al(), as(), cl(), cm(), cs(), ds(), f() (+10 more)

### Community 67 - "ad"
Cohesion: 0.11
Nodes (3): ad, b(), Um

### Community 68 - "iN"
Cohesion: 0.14
Nodes (19): aN(), ar(), au(), cr(), cu(), el(), fr(), iN() (+11 more)

### Community 69 - "Rv"
Cohesion: 0.15
Nodes (4): M_, rotate(), rotatedPoints(), Rv

### Community 71 - "A"
Cohesion: 0.14
Nodes (18): A(), addSignal(), aL(), cb(), cL(), eN(), eu(), hasOwnSignal() (+10 more)

### Community 72 - "r"
Cohesion: 0.15
Nodes (17): g(), ap(), Br(), C(), G(), c(), l(), Gm() (+9 more)

### Community 74 - "add"
Cohesion: 0.16
Nodes (16): add(), cell(), compareRef(), exprRef(), iu(), keyRef(), newcell(), operator() (+8 more)

### Community 75 - "lt"
Cohesion: 0.14
Nodes (16): addData(), addDataPipeline(), addProjection(), addScale(), addScaleProj(), bb(), ca(), er() (+8 more)

### Community 76 - "ba"
Cohesion: 0.20
Nodes (15): ba(), Do(), Eo(), g(), ga(), ia(), ka(), Kn() (+7 more)

### Community 78 - "transform"
Cohesion: 0.16
Nodes (15): as(), ba(), bu(), clean(), dp(), Ex(), _finish(), initTargets() (+7 more)

### Community 79 - "Nt"
Cohesion: 0.14
Nodes (14): az(), cz(), ez(), fz(), hz(), kz(), lz(), materialize() (+6 more)

### Community 80 - "jx"
Cohesion: 0.14
Nodes (15): By(), Gx(), jx(), jy(), Kx(), Lx(), Px(), Py() (+7 more)

### Community 81 - "Ct"
Cohesion: 0.21
Nodes (14): addBinding(), BN(), Ct(), Db(), fu(), get(), getData(), getScale() (+6 more)

### Community 82 - "s"
Cohesion: 0.22
Nodes (14): b_(), fieldRef(), group(), hC(), ib(), jB(), layout(), c() (+6 more)

### Community 83 - "jk"
Cohesion: 0.15
Nodes (5): Ik(), jk(), Nw(), Rw(), se

### Community 85 - "V"
Cohesion: 0.21
Nodes (12): bt(), fl(), y(), he(), init(), a(), Kv(), parameters() (+4 more)

### Community 86 - "PF"
Cohesion: 0.26
Nodes (4): constructor(), copy(), IF(), PF

### Community 87 - "xt"
Cohesion: 0.22
Nodes (13): du(), eb(), ft(), r(), hp(), sl(), su(), TN() (+5 more)

### Community 89 - ".mark"
Cohesion: 0.21
Nodes (5): Jp(), k_, n_(), ov(), Qv()

### Community 90 - ".setModified"
Cohesion: 0.20
Nodes (4): Bd(), Dd, Nd, Od

### Community 92 - "Pm"
Cohesion: 0.18
Nodes (10): aM(), c(), Im(), j(), Pm(), D(), F(), S() (+2 more)

### Community 93 - "lk"
Cohesion: 0.18
Nodes (10): aw(), gk(), hk(), lk(), Nk(), pk(), qk(), Rk() (+2 more)

### Community 94 - "hs"
Cohesion: 0.20
Nodes (12): cs(), ds(), fs(), gs(), hs(), h(), ms(), ps() (+4 more)

### Community 98 - "E"
Cohesion: 0.18
Nodes (7): E(), gc(), hc(), Qd(), ti(), xu(), zc()

### Community 100 - "za"
Cohesion: 0.24
Nodes (11): apply(), between(), connect(), debounce(), filter(), ha(), it(), ja() (+3 more)

### Community 101 - "F"
Cohesion: 0.20
Nodes (11): CN(), dt(), encode(), F(), lookup(), mp(), NN(), parent() (+3 more)

### Community 102 - "Gg"
Cohesion: 0.22
Nodes (11): ey(), fy(), Gg(), Ig(), ny(), ry(), Sy(), ty() (+3 more)

### Community 110 - "Se"
Cohesion: 0.24
Nodes (10): Ae(), at(), be(), _floor(), Jr(), Me(), v(), y() (+2 more)

### Community 111 - "_clipFinite"
Cohesion: 0.36
Nodes (10): _clipFinite(), _clipInfinite(), _clipSegment(), contains(), _edge(), _edgecode(), _project(), _regioncode() (+2 more)

### Community 112 - "xk"
Cohesion: 0.31
Nodes (10): dk(), kk(), wk(), xk(), a(), i(), o(), s() (+2 more)

### Community 113 - "m"
Cohesion: 0.20
Nodes (9): fh(), Ge(), f(), k(), gh(), Je(), m(), wh() (+1 more)

### Community 114 - "Oc"
Cohesion: 0.20
Nodes (4): Oc(), n(), r(), ue

### Community 116 - "kd"
Cohesion: 0.25
Nodes (5): Fd, k(), kd, vd(), w()

### Community 118 - "Cm"
Cohesion: 0.31
Nodes (8): Cm(), b(), n(), o(), v(), x(), y(), Fm()

### Community 119 - "pl"
Cohesion: 0.25
Nodes (9): gB(), i(), o(), gl(), ml(), pB(), pl(), rt() (+1 more)

### Community 122 - "shared-library.js"
Cohesion: 0.43
Nodes (7): events, load(), node(), renderDetail(), send(), state, token

### Community 125 - "vg"
Cohesion: 0.29
Nodes (8): ag(), bg(), mg(), my(), pg(), union(), vg(), yg()

### Community 126 - "rgb"
Cohesion: 0.25
Nodes (8): Bf(), displayable(), Jf(), kc(), rgb(), tf(), Xf(), zf()

### Community 127 - "ko"
Cohesion: 0.32
Nodes (8): cp(), go(), jO(), ko(), po(), pp(), up(), vo()

### Community 128 - "ht"
Cohesion: 0.39
Nodes (7): ht(), a(), i(), o(), r(), c(), jt()

### Community 129 - "Zg"
Cohesion: 0.32
Nodes (3): Kg(), Qg(), Zg

### Community 145 - "signal"
Cohesion: 0.29
Nodes (7): autosize(), background(), height(), padding(), signal(), width(), yz()

### Community 146 - "_clip"
Cohesion: 0.29
Nodes (7): _cell(), cellPolygon(), cellPolygons(), _clip(), neighbors(), renderCell(), _simplify()

### Community 147 - "sw"
Cohesion: 0.33
Nodes (7): ck(), _k(), Ok(), sw(), uw(), zk(), a()

### Community 148 - "Oa"
Cohesion: 0.33
Nodes (7): ea(), FA(), na(), Oa(), ra(), Sa(), ta()

### Community 149 - "vt"
Cohesion: 0.29
Nodes (7): il(), LN(), P_(), q_(), sp(), UN(), vt()

### Community 151 - "re"
Cohesion: 0.38
Nodes (6): re(), i(), p(), o(), r(), Ue()

### Community 154 - "yp"
Cohesion: 0.33
Nodes (6): bp(), fp(), Rp(), xp(), yp(), zp()

### Community 155 - "fork"
Cohesion: 0.33
Nodes (5): clone(), fork(), Pa(), reflow(), visit()

### Community 156 - "modified"
Cohesion: 0.33
Nodes (6): da(), evaluate(), marshall(), mb(), modified(), run()

### Community 157 - "eval"
Cohesion: 0.33
Nodes (6): eval(), insert(), modify(), reindex(), reinit(), remove()

### Community 158 - "ya"
Cohesion: 0.40
Nodes (6): Ga(), ka(), ma(), y(), c(), ya()

### Community 159 - "Ky"
Cohesion: 0.40
Nodes (3): Jg(), Ky, tv()

### Community 160 - "zz"
Cohesion: 0.40
Nodes (6): Jz(), removeDataListener(), removeSignalListener(), vz(), Xz(), zz()

### Community 162 - "Qt"
Cohesion: 0.73
Nodes (6): Qt(), a(), c(), l(), s(), u()

### Community 164 - "ResearchGap"
Cohesion: 0.40
Nodes (4): ResearchGap, Evidence, Outline, Proposal

### Community 165 - "Bz"
Cohesion: 0.40
Nodes (5): addDataListener(), addEventListener(), addSignalListener(), Bz(), pz()

### Community 166 - "bD"
Cohesion: 0.50
Nodes (3): bD(), f(), h()

### Community 167 - "va"
Cohesion: 0.40
Nodes (5): logger(), newtuple(), va(), w(), wa()

### Community 169 - "Sg"
Cohesion: 0.50
Nodes (4): Cg(), Fg(), Sg(), l()

### Community 170 - "a"
Cohesion: 0.50
Nodes (4): Iw(), jw(), qw(), a()

### Community 171 - "Le"
Cohesion: 0.83
Nodes (4): Le(), c(), l(), u()

### Community 172 - "_resetRenderer"
Cohesion: 0.50
Nodes (4): loader(), renderer(), _resetRenderer(), tooltip()

### Community 176 - "update"
Cohesion: 0.67
Nodes (3): incrementAll(), incrementOne(), update()

## Knowledge Gaps
- **46 isolated node(s):** `OPENALEX_API_KEY`, `OPENALEX_API_KEY_FALLBACK`, `JAVA_HOME`, `dev.litreview:literature-review`, `Requests to OpenAlex, doi.org and hosted AI provider` (+41 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 599 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **85 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Paper` connect `Paper` to `BibService`, `AiProvider`, `com.fasterxml.jackson.databind.ObjectMapper`, `AgentWorkspaceController.java`, `.state`, `.main`, `Insight`, `WorkspaceService`, `.safe`, `list`, `LibraryController`, `LiteratureSearchService`, `ResearchRun`, `RunReport`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Are the 65 inferred relationships involving `n()` (e.g. with `Ae()` and `c()`) actually correct?**
  _`n()` has 65 INFERRED edges - model-reasoned connections that need verification._
- **What connects `OPENALEX_API_KEY`, `OPENALEX_API_KEY_FALLBACK`, `JAVA_HOME` to the rest of the system?**
  _46 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Paper` be split into smaller, more focused modules?**
  _Cohesion score 0.08749282845668388 - nodes in this community are weakly interconnected._
- **Why does `l()` connect `u` to `vega.min.js`, `vega-lite.min.js`, `va`, `xm`, `D`, `vi`, `e`, `sf`, `ep`, `n`, `i`, `r`, `add`, `Ct`, `s`, `Pm`, `F`, `Se`, `m`, `Cm`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Are the 54 inferred relationships involving `e()` (e.g. with `A()` and `aa()`) actually correct?**
  _`e()` has 54 INFERRED edges - model-reasoned connections that need verification._
- **Should `AiProvider` be split into smaller, more focused modules?**
  _Cohesion score 0.09175377468060394 - nodes in this community are weakly interconnected._
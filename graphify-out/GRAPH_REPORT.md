# Graph Report - Syntheos  (2026-12-08)

## Corpus Check
- Corpus is ~24,945 words - fits in a single context window. You may not need a graph.

## Summary
- 624 nodes · 1423 edges · 38 communities (25 shown, 13 thin omitted)
- Extraction: 80% EXTRACTED · 20% INFERRED · 0% AMBIGUOUS · INFERRED: 290 edges (avg confidence: 0.85)
- Token cost: 180,026 input · 0 output

## Community Hubs (Navigation)
- Paper Model Accessors
- AI Provider and Model Seam
- Java and Python Imports
- Workspace State and Sessions
- BibTeX and Review Ingest
- Agent Workspace Front End
- Evidence Extraction
- Corpus Import Pipeline
- Python Tooling Scripts
- Web Controllers
- DOI Lookup and Agent API
- Citation Checks
- Research Gap Models
- Legal and Footer Pages
- Import and Ingest Pages
- Workspace Views
- Content Enrichment and Runtime
- Marketing Navigation Pages
- AI Provider Decisions
- Blog and Feature Posts
- Project Context Notes
- Search Results Script
- Elicit Parity Notes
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

## God Nodes (most connected - your core abstractions)
1. `Paper` - 91 edges
2. `WorkspaceService` - 46 edges
3. `CorpusImportService` - 23 edges
4. `LlmExtractionService` - 23 edges
5. `DoiContentService` - 22 edges
6. `Insight` - 19 edges
7. `AiProvider` - 18 edges
8. `WorkspaceController` - 18 edges
9. `DoiService` - 17 edges
10. `PdfExtractionService` - 17 edges

## Surprising Connections (you probably didn't know these)
- `Blog page (What's new in EvidenceLab)` --semantically_similar_to--> `closing fragment with full footer`  [INFERRED] [semantically similar]
  src/main/resources/static/blog.html → src/main/resources/templates/fragments/marketing-bottom.html
- `Blog page (What's new in EvidenceLab)` --semantically_similar_to--> `navigation fragment`  [INFERRED] [semantically similar]
  src/main/resources/static/blog.html → src/main/resources/templates/fragments/marketing-nav.html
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
- **Source-grounding guards against unsupported model output** — readme_evidence_extraction, readme_doi_citation_check, corpus_validation_validation_scope, readme_regression_checks [INFERRED 0.85]
- **External scholarly retrieval sources** — readme_openalex, readme_crossref, readme_europe_pmc, readme_doicontentservice, readme_literaturesearchservice [EXTRACTED 1.00]
- **Marketing pages composed from nav and bottom fragments** — src_main_resources_templates_fragments_marketing_nav_navigation_fragment, src_main_resources_templates_fragments_marketing_bottom_bottom_fragment, src_main_resources_templates_landing, src_main_resources_templates_solution, src_main_resources_templates_industry, src_main_resources_templates_public_page, src_main_resources_templates_solution_search [EXTRACTED 1.00]
- **App pages sharing the app sidebar** — src_main_resources_templates_fragments_app_sidebar_sidebar_fragment, src_main_resources_templates_workspace, src_main_resources_templates_imports, src_main_resources_templates_index [EXTRACTED 1.00]
- **Source-checked evidence and citation verification** — src_main_resources_static_blog_citation_doi_verification, src_main_resources_templates_solution_search_gemini_research_agent, src_main_resources_templates_landing_differentiators, src_main_resources_static_terms_ai_output_human_review, src_main_resources_templates_index_evidence_modal [INFERRED 0.75]

## Communities (38 total, 13 thin omitted)

### Community 0 - "Paper Model Accessors"
Cohesion: 0.07
Nodes (8): Paper, PaperSearch, DoiContentService, LiteratureSearchService, Result, RegressionCheck, DoiContentService, DoiService

### Community 1 - "AI Provider and Model Seam"
Cohesion: 0.08
Nodes (9): Model, AiProvider, AiException, Config, AiUsageGuard, Usage, ResearchAgentService, Screened (+1 more)

### Community 3 - "Workspace State and Sessions"
Cohesion: 0.09
Nodes (7): WorkspaceState, AgentSession, ResearchReport, ResearchRoutine, SystematicReview, WorkspaceService, WorkspaceController

### Community 4 - "BibTeX and Review Ingest"
Cohesion: 0.10
Nodes (3): BibService, ReviewController, BibliographyCheck

### Community 5 - "Agent Workspace Front End"
Cohesion: 0.17
Nodes (35): app, appendCited(), buildArtifacts(), clean(), download(), downloadChart(), forestRows(), inspect() (+27 more)

### Community 6 - "Evidence Extraction"
Cohesion: 0.10
Nodes (4): Insight, LlmExtractionService, PdfExtractionService, EvidenceGuardCheck

### Community 7 - "Corpus Import Pipeline"
Cohesion: 0.14
Nodes (3): CorpusImportService, Seed, CorpusController

### Community 8 - "Python Tooling Scripts"
Cohesion: 0.09
Nodes (4): request(), get(), install(), FakeModel

### Community 9 - "Web Controllers"
Cohesion: 0.18
Nodes (4): MarketingController, Feature, Industry, Panel

### Community 12 - "Research Gap Models"
Cohesion: 0.18
Nodes (6): ResearchGap, Evidence, Outline, Proposal, RunAnalysis, Point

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
Cohesion: 0.18
Nodes (8): DoiContentService, Europe PMC, EvidenceLab, OpenAI-compatible / Ollama endpoint, Spring Boot single-app (UI + API), Ollama, Qwen3 4B model, Third-party components notice

### Community 17 - "Marketing Navigation Pages"
Cohesion: 0.18
Nodes (11): Marketing navigation fragment, navigation fragment, site.js script (burger menu), Industry page template, Search-Collect-Review-Export process, Industry use cases search grid, Public marketing page template, Research landscapes section (+3 more)

### Community 18 - "AI Provider Decisions"
Cohesion: 0.24
Nodes (6): AiProvider, AiUsageGuard (Gemini usage cap), Gemini provider, LlmExtractionService, OpenRouter provider, Regression checks (AiUsageGuardCheck, RegressionCheck, EvidenceGuardCheck)

### Community 19 - "Blog and Feature Posts"
Cohesion: 0.24
Nodes (9): Blog page (What's new in EvidenceLab), Blog post: Imports bring your own papers, Blog post: Research agent briefs from checked sources, Blog post: Screening with recorded reasons, Blog post: Routines keep a topic up to date, Excel paper list import form, Latest releases links to blog, Research agent on Gemini 3.1 Flash-Lite (+1 more)

### Community 20 - "Project Context Notes"
Cohesion: 0.25
Nodes (7): model/Paper (venue, citedBy, openAccessUrl), EvidenceLab project context notes, Feynman/Ollama live agent test, Web controllers (Marketing, Workspace, Review, Corpus, AgentWorkspace), ResearchAgentService, data/workspace.json store, WorkspaceService

### Community 21 - "Search Results Script"
Cohesion: 0.36
Nodes (6): apply(), open(), save(), showSaved(), syncSelection(), visible()

### Community 22 - "Elicit Parity Notes"
Cohesion: 0.29
Nodes (4): Elicit (elicit.com), EvidenceLab vs Elicit feature gap table, Elicit public site and feature audit, Reviews, reports and routines

### Community 23 - "Corpus Validation Papers"
Cohesion: 0.25
Nodes (8): Attention Is All You Need (10.48550/arXiv.1706.03762), Deep Residual Learning for Image Recognition (10.1109/CVPR.2016.90), Heterogeneous Federated Learning (10.1145/3625558), research_papers_combined.xlsx (101-paper corpus), RETRACTED: The renewable energy role in global energy transformations (10.1016/j.ref.2024.100545), Supplied paper corpus validation, Supplied-title / DOI mismatch warnings, CorpusImportService

### Community 24 - "Literature Search Sources"
Cohesion: 0.33
Nodes (5): Green Cybersecurity DOI correction (10.1109/access.2025.3602451), Crossref, DoiService, LiteratureSearchService, OpenAlex

### Community 25 - "AI Search Solution Page"
Cohesion: 0.29
Nodes (6): AI search solution page template, Data sources: OpenAlex, Crossref, DOI.org, library, uploads, AI search FAQ, Search demo with library papers table, search.js results toolbar script, Search results view

### Community 27 - "Agent Workspace Template"
Cohesion: 0.53
Nodes (6): Research agent workspace template, agentForm research composer, agent-workspace.js script, Artifact canvas pane, Research mode selector (Balanced/Deep/Fast), Saved research sessions list

### Community 28 - "Landing Page"
Cohesion: 0.50
Nodes (4): Landing page template, Feature rows demos, Hero research agent prompt, Research agent prompt form

## Knowledge Gaps
- **44 isolated node(s):** `dev.litreview:literature-review`, `JAVA_HOME`, `Spring Boot single-app (UI + API)`, `CorpusImportService`, `DoiService` (+39 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 144 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **13 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Paper` connect `Paper Model Accessors` to `AI Provider and Model Seam`, `Java and Python Imports`, `Workspace State and Sessions`, `BibTeX and Review Ingest`, `Evidence Extraction`, `Corpus Import Pipeline`, `Web Controllers`, `DOI Lookup and Agent API`, `Citation Checks`, `Research Gap Models`?**
  _High betweenness centrality (0.208) - this node is a cross-community bridge._
- **What connects `dev.litreview:literature-review`, `JAVA_HOME`, `Spring Boot single-app (UI + API)` to the rest of the system?**
  _44 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Paper Model Accessors` be split into smaller, more focused modules?**
  _Cohesion score 0.06793206793206794 - nodes in this community are weakly interconnected._
- **Why does `Supplied paper corpus validation` connect `Corpus Validation Papers` to `Literature Search Sources`, `Python Tooling Scripts`, `AI Provider Decisions`, `Project Context Notes`?**
  _High betweenness centrality (0.118) - this node is a cross-community bridge._
- **Should `AI Provider and Model Seam` be split into smaller, more focused modules?**
  _Cohesion score 0.07541478129713423 - nodes in this community are weakly interconnected._
- **Why does `WorkspaceService` connect `Workspace State and Sessions` to `Paper Model Accessors`, `AI Provider and Model Seam`, `Java and Python Imports`, `BibTeX and Review Ingest`, `Evidence Extraction`, `Corpus Import Pipeline`, `Web Controllers`, `DOI Lookup and Agent API`?**
  _High betweenness centrality (0.105) - this node is a cross-community bridge._
- **Should `Java and Python Imports` be split into smaller, more focused modules?**
  _Cohesion score 0.06802721088435375 - nodes in this community are weakly interconnected._
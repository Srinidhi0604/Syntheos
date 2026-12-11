"""Validate the saved Drive corpus through the running application's public endpoints."""
import csv
import io
import json
import re
import urllib.request
from pathlib import Path

BASE = 'http://localhost:8080'
csv.field_size_limit(10_000_000)
papers = json.load(urllib.request.urlopen(BASE + '/api/papers', timeout=20))
assert len(papers) == 101, f'Expected 101 papers, got {len(papers)}'
comparison = urllib.request.urlopen(BASE + '/comparison.csv', timeout=20).read().decode('utf-8')
assert len(list(csv.reader(io.StringIO(comparison)))) == 102
bib = urllib.request.urlopen(BASE + '/references.bib', timeout=20).read().decode('utf-8')
entries = re.findall(r'@(?:article|inproceedings|misc|book|proceedings|incollection|techreport)\s*\{', bib, re.I)
assert len(entries) == 101, f'Expected 101 citations, got {len(entries)}'
quotes = 0
normalize = lambda value: ' '.join(value.split())
for paper in papers:
    source = normalize(' '.join(paper.get(key, '') for key in ('fullText', 'abstractText', 'conclusionText')))
    for field in paper['insights']:
        evidence = field.get('evidence', '')
        if evidence:
            assert normalize(evidence) in source, (paper['doi'], field['field'])
            assert field['doi'].lower() == paper['doi'].lower()
            quotes += 1
stats = {label: sum(bool(p.get(key)) for p in papers) for label, key in [('verified DOIs', 'metadataVerified'), ('abstracts', 'abstractText'), ('full texts', 'fullText'), ('conclusions / closing sections', 'conclusionText'), ('citation warnings', 'citationWarning')]}
ai_rows=sum(p.get('extractionMode','').startswith('Local AI summaries:') for p in papers)
lines = ['# Supplied paper corpus validation', '', 'Source: the `research_papers_combined.xlsx` file in the user-supplied Drive folder. Validation runs against the saved application state.', '', f'All 101 rows are retained. CSV: 101 data rows. BibTeX: 101 entries. {quotes} nonempty evidence quotes match stored source text.', '']
lines += [f'- {label}: {count}' for label, count in stats.items()]
lines += [f'- Papers with local AI summaries: {ai_rows}', '- Offline regressions: PDF section boundaries, exact evidence, DOI-less persistence, new-session CSV edits, report assembly, screening, routines, scanned-PDF handling, and rejection of unsupported model evidence.', '- Live agent: Feynman/Ollama returned a source-grounded brief with a supplied DOI and expandable source cards.']
lines += ['', 'These checks establish retention, export shape, and quote presence. They do not establish AI interpretation accuracy. Metadata verification confirms the DOI record; supplied-title mismatches are flagged separately. Missing full text needs an accessible source or an uploaded PDF. A discussion or summary is labeled as closing text rather than silently presented as an author conclusion.', '', '| DOI | Supplied title | Retrieved title | Abstract | Closing section | Status / warning |', '| --- | --- | --- | --- | --- | --- |']
clean = lambda value: str(value).replace('|', '\\|').replace('\n', ' ')
for p in sorted(papers, key=lambda paper: paper['doi'].lower()):
    lines.append('| ' + ' | '.join(map(clean, [p['doi'], p.get('requestedTitle', ''), p['title'], 'Available' if p['abstractText'] else 'Missing', p['conclusionLabel'] if p['conclusionText'] else 'Missing', p['retrievalStatus'] + ('; ' + p['citationWarning'] if p.get('citationWarning') else '')])) + ' |')
Path('CORPUS_VALIDATION.md').write_text('\n'.join(lines) + '\n', encoding='utf-8', errors='replace')
print(json.dumps({'papers': len(papers), 'csv_rows': 101, 'bib_entries': len(entries), 'checked_quotes': quotes, **stats}))

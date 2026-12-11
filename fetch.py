import csv, json, os, sys, urllib.parse, urllib.request

KEY = os.environ["OPENALEX_API_KEY"]
QUERY = sys.argv[1] if len(sys.argv) > 1 else "federated learning healthcare"
WANT = 500

papers, cursor = [], "*"
while cursor and len(papers) < WANT:
    params = urllib.parse.urlencode({
        "search": QUERY, "per_page": 100, "cursor": cursor, "api_key": KEY,
    })
    with urllib.request.urlopen(f"https://api.openalex.org/works?{params}", timeout=60) as r:
        data = json.load(r)
    papers += data["results"]
    cursor = data["meta"]["next_cursor"]

with open("papers.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["title", "year", "doi", "citations", "pdf_url"])
    for p in papers[:WANT]:
        loc = p.get("best_oa_location") or {}
        w.writerow([p["title"], p["publication_year"], p["doi"],
                    p["cited_by_count"], loc.get("pdf_url")])

print(f"Saved {len(papers[:WANT])} papers for '{QUERY}' to papers.csv")

"""Compare Node-rendered pages with the compatibility service on the same Compose network."""
import json
import subprocess
import sys
from html.parser import HTMLParser


class Markup(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.events = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.events.append((tag, sorted((k, v or "") for k, v in attrs if k != "xmlns:th")))

    def handle_endtag(self, tag):
        self.events.append(("/" + tag,))

    def handle_data(self, text):
        if text.strip():
            self.events.append(("text", text.strip()))


# The service is private to Compose. Read only public pages with no credentials.
script = """
const paths=['/', '/welcome','/pricing','/customer-stories','/resources','/ai-for-pharma',
  ...['pharma','medtech','consumer-goods','policy','academia','edu','cpg'].map(x=>'/industries/'+x),
  ...['agent','reports','reviews','pharma'].map(x=>'/app/'+x)];
for(const path of paths){
  const [a,b]=await Promise.all([fetch('http://127.0.0.1:8080'+path),fetch(process.env.CORE_URL+path)]);
  if(!a.ok||!b.ok||a.headers.get('x-syntheos-renderer')!=='node')throw Error(path);
  console.log(JSON.stringify([path,await a.text(),await b.text()]));
}
"""
cmd = ["docker", "compose", *sys.argv[1:], "exec", "-T", "gateway", "node", "--input-type=module", "-e", script]
lines = subprocess.check_output(cmd).decode("utf-8").splitlines()
for line in lines:
    path, actual, expected = json.loads(line)
    a, b = Markup(actual).events, Markup(expected).events
    if a != b:
        index = next((i for i, pair in enumerate(zip(a, b)) if pair[0] != pair[1]), min(len(a), len(b)))
        raise AssertionError(f"{path} event {index} differs: {a[index:index+1]} vs {b[index:index+1]}")
print(f"{len(lines)} pages matched the compatibility service.")

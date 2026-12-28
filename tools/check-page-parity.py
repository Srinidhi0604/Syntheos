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


# The service is private to Compose. Public pages are read with no credentials. The three workspace pages sit behind sign-in, so
# they are read with a throwaway account registered on the gateway (the same pattern as platform/check.mjs).
script = """
const gateway='http://127.0.0.1:8080';
const publicPaths=['/', '/welcome','/pricing','/customer-stories','/resources','/ai-for-pharma',
  ...['medtech','consumer-goods','policy','academia','edu','cpg'].map(x=>'/industries/'+x)];
const privatePaths=['agent','reports','reviews'].map(x=>'/app/'+x);
const entry=await fetch(gateway+'/api/auth/email/register',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({email:`page-parity-${crypto.randomUUID()}@demo.local`,password:crypto.randomUUID()})});
await entry.body?.cancel();
const cookie=entry.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
if(!cookie)throw Error('could not sign in to read the workspace pages');
for(const path of [...publicPaths,...privatePaths]){
  const headers=privatePaths.includes(path)?{cookie}:{};
  const [a,b]=await Promise.all([fetch(gateway+path,{headers,redirect:'manual'}),fetch(process.env.CORE_URL+path)]);
  if(!a.ok||!b.ok||a.headers.get('x-syntheos-renderer')!=='node')throw Error(path+' '+a.status+' '+b.status);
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

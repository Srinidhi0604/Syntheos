import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer

root = Path(__file__).resolve().parents[1]
libs = root / '.codex-review/test-libs'
libs.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(root / 'target/literature-review-0.1.0.jar') as archive:
    for name in archive.namelist():
        if name.startswith('BOOT-INF/lib/') and name.endswith('.jar'):
            (libs / Path(name).name).write_bytes(archive.read(name))
classes = root / '.codex-review/regression'
classes.mkdir(exist_ok=True)
classpath = os.pathsep.join([str(root / 'target/classes'), str(libs / '*'), str(classes)])
subprocess.run(['javac', '-cp', classpath, '-d', str(classes), str(root / 'tools/RegressionCheck.java'), str(root / 'tools/EvidenceGuardCheck.java'), str(root / 'tools/AiUsageGuardCheck.java'), str(root / 'tools/ResearchRunCheck.java'), str(root / 'tools/SourceAndChartCheck.java'), str(root / 'tools/StructureCheck.java'), str(root / 'tools/MutationCheck.java')], check=True)
subprocess.run(['java', '-cp', classpath, 'AiUsageGuardCheck'], check=True)
subprocess.run(['java', '-cp', classpath, 'SourceAndChartCheck'], check=True)
subprocess.run(['java', '-cp', classpath, 'StructureCheck', str(root)], check=True)
subprocess.run(['java', '-cp', classpath, 'MutationCheck'], check=True)
with tempfile.TemporaryDirectory(prefix='evidencelab-regression-') as work:
    env = dict(os.environ)
    env.pop('GEMINI_API_KEY', None)
    env.pop('OPENAI_API_KEY', None)
    env.pop('OPENAI_BASE_URL', None)
    env.pop('OPENROUTER_API_KEY', None)
    env['OPENROUTER_PROVIDER'] = 'local'
    with tempfile.TemporaryDirectory(prefix='evidencelab-research-') as research_work:
        subprocess.run(['java', '-cp', classpath, 'ResearchRunCheck'], cwd=research_work, env=env, check=True)
    subprocess.run(['java', '-cp', classpath, 'RegressionCheck', str(root / 'data/test-corpus/research_papers_combined.xlsx')], cwd=work, env=env, check=True)

class FakeModel(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length', 0)))
        fields = [{'field': 'Abstract Focus', 'value': 'An invented result', 'evidence': 'A quote not in the paper'}, {'field': 'Conclusion', 'value': 'An unbacked conclusion', 'evidence': ''}]
        fields += [{'field': label, 'value': 'Not explicitly stated in the supplied text.', 'evidence': ''} for label in ['Key Contributions (with metrics)', 'Drawbacks / Gaps', 'Future Work']]
        body = json.dumps({'choices': [{'message': {'content': json.dumps({'fields': fields})}}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *_):
        pass

server = HTTPServer(('127.0.0.1', 0), FakeModel)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    env['OPENAI_BASE_URL'] = f'http://127.0.0.1:{server.server_port}/v1'
    subprocess.run(['java', '-cp', classpath, 'EvidenceGuardCheck'], cwd=root, env=env, check=True)
finally:
    server.shutdown()

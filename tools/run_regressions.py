import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer


def _jdk_tool(name):
    """Resolve a JDK tool, preferring JAVA_HOME; PATH java is an Apple stub on macOS."""
    home = os.environ.get('JAVA_HOME')
    if home:
        candidate = Path(home) / 'bin' / name
        if candidate.is_file():
            return str(candidate)
    found = shutil.which(name)
    if found and subprocess.run([found, '-version'], capture_output=True).returncode == 0:
        return found
    raise SystemExit(
        f'Cannot find a working {name}. Set JAVA_HOME to a JDK 17 install, e.g.\n'
        '  export JAVA_HOME=/opt/homebrew/opt/openjdk@17'
    )


JAVAC = _jdk_tool('javac')
JAVA = _jdk_tool('java')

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
subprocess.run([JAVAC, '-cp', classpath, '-d', str(classes), str(root / 'tools/RegressionCheck.java'), str(root / 'tools/EvidenceGuardCheck.java'), str(root / 'tools/AiUsageGuardCheck.java'), str(root / 'tools/ResearchRunCheck.java'), str(root / 'tools/SourceAndChartCheck.java'), str(root / 'tools/StructureCheck.java'), str(root / 'tools/MutationCheck.java'), str(root / 'tools/SeedLibrary.java'), str(root / 'tools/BibliographyCheck.java'), str(root / 'tools/AlphaFoldCheck.java'), str(root / 'tools/DossierCheck.java')], check=True)
subprocess.run([JAVA, '-cp', classpath, 'AiUsageGuardCheck'], check=True)
subprocess.run([JAVA, '-cp', classpath, 'SourceAndChartCheck'], check=True)
subprocess.run([JAVA, '-cp', classpath, 'StructureCheck', str(root)], check=True)
subprocess.run([JAVA, '-cp', classpath, 'MutationCheck'], check=True)
subprocess.run([JAVA, '-cp', classpath, 'DossierCheck'], check=True)
subprocess.run([JAVA, '-cp', classpath, 'AlphaFoldCheck', str(root)], check=True)
node = shutil.which('node')
if node:
    subprocess.run([node, str(root / 'tools/check-alphafold-view.cjs')], check=True)
with tempfile.TemporaryDirectory(prefix='evidencelab-regression-') as work:
    env = dict(os.environ)
    env.pop('GEMINI_API_KEY', None)
    env.pop('OPENAI_API_KEY', None)
    env.pop('OPENAI_BASE_URL', None)
    env.pop('OPENROUTER_API_KEY', None)
    env['OPENROUTER_PROVIDER'] = 'local'
    with tempfile.TemporaryDirectory(prefix='evidencelab-research-') as research_work:
        subprocess.run([JAVA, '-cp', classpath, 'ResearchRunCheck'], cwd=research_work, env=env, check=True)
    subprocess.run([JAVA, '-cp', classpath, 'RegressionCheck', str(root / 'data/test-corpus/research_papers_combined.xlsx')], cwd=work, env=env, check=True)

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
    subprocess.run([JAVA, '-cp', classpath, 'EvidenceGuardCheck'], cwd=root, env=env, check=True)
finally:
    server.shutdown()


def export_checks():
    """BibliographyCheck and validate_corpus.py: the two export checks that need a running server.

    They were written to be run by hand against localhost:8080 with the 101-paper corpus loaded,
    so nothing ran them. The jar is started here on a spare port over a seeded throwaway library
    instead, and both derive the expected count from /api/papers rather than a hardcoded 101.
    """
    jar = root / 'target/literature-review-0.1.0.jar'
    if not jar.is_file():
        raise SystemExit(f'Cannot find {jar}. Run ./mvnw -B clean package first.')
    with tempfile.TemporaryDirectory(prefix='evidencelab-export-') as work:
        subprocess.run([JAVA, '-cp', classpath, 'SeedLibrary'], cwd=work, check=True)
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        base = f'http://127.0.0.1:{port}'
        server = subprocess.Popen(
            [JAVA, '-jar', str(jar), '--server.address=127.0.0.1', f'--server.port={port}'],
            cwd=work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(120):
                if server.poll() is not None:
                    raise SystemExit(f'The server exited with {server.returncode} before it was ready.')
                try:
                    urllib.request.urlopen(base + '/api/papers', timeout=2).read()
                    break
                except Exception:
                    time.sleep(0.5)
            else:
                raise SystemExit(f'The server did not answer on {base} within 60s.')
            subprocess.run([JAVA, '-cp', classpath, 'BibliographyCheck', base], check=True)
            report = Path(work) / 'CORPUS_VALIDATION.md'
            subprocess.run([sys.executable, '-I', str(root / 'tools/validate_corpus.py'), str(report)],
                           env={**os.environ, 'SYNTHEOS_BASE': base}, check=True)
            print(f'PASS: BibTeX and CSV exports match the library; report written to {report}')
        finally:
            server.terminate()
            try:
                server.wait(timeout=20)
            except subprocess.TimeoutExpired:
                server.kill()


export_checks()

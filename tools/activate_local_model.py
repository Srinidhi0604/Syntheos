"""Create the local inference profile after Ollama finishes downloading its weights."""
import json
from pathlib import Path
import time
import urllib.request

def request(path, body=None, timeout=30):
    payload = None if body is None else json.dumps(body).encode()
    return json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:11434' + path, data=payload, headers={'Content-Type': 'application/json'}), timeout=timeout))

while not any(m['name'].startswith('qwen3:0.6b') for m in request('/api/tags')['models']):
    time.sleep(10)
print('Weights present; creating local inference profile', flush=True)
print(request('/api/create', {'model': 'evidencelab-local', 'from': 'qwen3:0.6b', 'parameters': {'num_ctx': 16384, 'num_predict': 1600, 'temperature': 0}, 'stream': False}, timeout=120), flush=True)
result = request('/v1/chat/completions', {'model': 'evidencelab-local', 'temperature': 0, 'max_tokens': 64, 'reasoning_effort': 'none', 'response_format': {'type': 'json_object'}, 'messages': [{'role': 'user', 'content': '/no_think Return exactly this JSON: {"ready":true}'}]}, timeout=180)
content = result['choices'][0]['message']['content']
assert json.loads(content)['ready'] is True, content
Path('data/ai.properties').write_text('baseUrl=http://127.0.0.1:11434/v1\nmodel=evidencelab-local\n', encoding='utf-8')
print('PASS: local OpenAI-compatible JSON inference; extraction configuration activated', flush=True)

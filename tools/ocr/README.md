# Workpad OCR with DeepSeek-OCR

The Workpad at `/app/workpad` sends each sketch as a PNG to an OpenAI-compatible `POST {SYNTHEOS_OCR_URL}/chat/completions` endpoint and reads `choices[0].message.content`. Any server that accepts this request works:

```json
{"model": "deepseek-ai/DeepSeek-OCR", "temperature": 0, "max_tokens": 2048,
 "messages": [{"role": "user", "content": [
   {"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}},
   {"type": "text", "text": "Free OCR."}]}]}
```

[DeepSeek-OCR](https://huggingface.co/deepseek-ai/DeepSeek-OCR) is MIT licensed. Both options below need an NVIDIA GPU with CUDA. Without a GPU, leave `SYNTHEOS_OCR_URL` unset and type labels on the Workpad, or point it at a GPU host on your network.

## Option A: vLLM (recommended)

From the [vLLM DeepSeek-OCR recipe](https://docs.vllm.ai/projects/recipes/en/latest/DeepSeek/DeepSeek-OCR.html), on Linux or WSL2:

```bash
uv venv
source .venv/bin/activate
uv pip install -U vllm --torch-backend auto

vllm serve deepseek-ai/DeepSeek-OCR \
  --logits_processors vllm.model_executor.models.deepseek_ocr:NGramPerReqLogitsProcessor \
  --no-enable-prefix-caching \
  --mm-processor-cache-gb 0
```

The server listens on `http://localhost:8000/v1`. The recipe says "It's important to use the custom logits processor" and that the model "works better with plain prompts than instruction formats", so keep the prompt as `Free OCR.`.

The recipe's client example also passes per-request settings in `extra_body`:

```python
extra_body={
    "skip_special_tokens": False,
    "vllm_xargs": {"ngram_size": 30, "window_size": 90,
                   "whitelist_token_ids": [128821, 128822]},  # <td>, </td>
}
```

These limit repeated n-grams in long documents. Workpad sketches produce short text, so the plain request above is enough; add these fields if you see repeated output.

## Option B: bundled transformers sidecar

`deepseek_ocr_server.py` loads the model with transformers as the model card shows and serves `GET /health` and `POST /v1/chat/completions`. The model loads on the first OCR request, so the first call is slow. The model card tested Python 3.12.9 with CUDA 11.8.

```bash
python -m venv .venv-ocr
source .venv-ocr/bin/activate            # Windows: .venv-ocr\Scripts\Activate.ps1
pip install torch==2.6.0 --index-url https://download.pytorch.org/whl/cu118
pip install -r tools/ocr/requirements.txt
pip install flash-attn==2.7.3 --no-build-isolation
python tools/ocr/deepseek_ocr_server.py --host 127.0.0.1 --port 8000
```

| Flag | Env var | Default |
|---|---|---|
| `--host` | `OCR_HOST` | `127.0.0.1` |
| `--port` | `OCR_PORT` | `8000` |
| `--model` | `OCR_MODEL` | `deepseek-ai/DeepSeek-OCR` |
| `--size` | `OCR_SIZE` | `gundam` (also `tiny`, `small`, `base`, `large`) |

Size presets are the model card's. The prompt is prefixed with `<image>\n` as on the model card. Without CUDA, `/health` still answers (`"cuda": false`) and OCR requests return HTTP 503 with an explanation.

## Point Syntheos at the server

| Variable | Default | Purpose |
|---|---|---|
| `SYNTHEOS_OCR_URL` | unset (OCR off) | Base URL, e.g. `http://localhost:8000/v1` |
| `SYNTHEOS_OCR_MODEL` | `deepseek-ai/DeepSeek-OCR` | `model` field in the request |
| `SYNTHEOS_OCR_KEY` | unset | Optional bearer token |
| `SYNTHEOS_OCR_PROMPT` | `Free OCR.` | Text part of the request, for mode `text`. The model card's vLLM example uses `prompt = "<image>\nFree OCR."`; the `<image>` part is the separate image content block here. |
| `SYNTHEOS_OCR_FIGURE_PROMPT` | `<\|grounding\|>Convert the document to markdown.` | Text part of the request for mode `figure`, used when the Workpad sends a drawn diagram. This is the model card's own grounding prompt (`prompt = "<image>\n<\|grounding\|>Convert the document to markdown. "`); the card lists no figure-specific prompt, so none is invented here. |
| `SYNTHEOS_OCR_TIMEOUT_SECONDS` | `120` | Request timeout |
| `SYNTHEOS_OCR_EXTRA_BODY` | unset | Optional JSON object whose fields are merged into the top level of each request (an OpenAI client's `extra_body`). Only for vLLM: set `{"vllm_xargs":{"ngram_size":30,"window_size":90,"whitelist_token_ids":[128821,128822]}}` to enable the recipe's n-gram logits processor, which prevents repetition loops. Leave `skip_special_tokens` at its default so special tokens don't leak into the text. Invalid JSON is logged once and ignored. |

PowerShell:

```powershell
$env:SYNTHEOS_OCR_URL = "http://localhost:8000/v1"
$env:SYNTHEOS_OCR_MODEL = "deepseek-ai/DeepSeek-OCR"
$env:SYNTHEOS_OCR_TIMEOUT_SECONDS = "120"
```

bash:

```bash
export SYNTHEOS_OCR_URL=http://localhost:8000/v1
export SYNTHEOS_OCR_MODEL=deepseek-ai/DeepSeek-OCR
export SYNTHEOS_OCR_TIMEOUT_SECONDS=120
```

Then start Syntheos as usual.

## Check the endpoint

```bash
curl -s http://localhost:8000/health    # sidecar only
IMG=$(base64 -w0 sketch.png)             # macOS: base64 -i sketch.png
curl -s http://localhost:8000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"deepseek-ai/DeepSeek-OCR\",\"temperature\":0,\"max_tokens\":2048,\"messages\":[{\"role\":\"user\",\"content\":[{\"type\":\"image_url\",\"image_url\":{\"url\":\"data:image/png;base64,$IMG\"}},{\"type\":\"text\",\"text\":\"Free OCR.\"}]}]}"
```

The text is in `choices[0].message.content`.

## Limits

DeepSeek-OCR is trained mainly on printed documents. Accuracy on mouse-drawn handwriting varies with stroke size and neatness; write protein names and accessions in clear block capitals and check the recognised text before using it. Typed labels on the Workpad skip OCR entirely and always work, with or without a GPU.

## Workpad endpoints

`POST /api/workpad/ocr` takes `{"image":"data:image/png;base64,...","mode":"text"}`. `mode` is optional: `text` (the default) sends the text prompt, `figure` sends the figure prompt for a drawn diagram. The response echoes the mode it used.

`POST /api/workpad/structure` analyzes a structure drawn on the Workpad. It answers `{"steps":[...]}`, one step per check, each with a `status` of `done`, `unavailable` or `manual`. Every number in a step comes from a service call or a calculation over the sequence; a check that cannot be answered says why instead of guessing.

**Folding is currently unavailable upstream.** `FoldService` posts to the public ESMFold endpoint at `api.esmatlas.com`, which has been retired: it now answers HTTP 410 and points to ESMFold2 at `https://biohub.ai/api/v1/fold`, which needs a Biohub API key and returns raw coordinate arrays rather than PDB text ([docs](https://docs.biohub.ai/api/protein/models/fold)). Until that is wired up, the `fold` step of `/api/workpad/structure` reports `unavailable` with that reason and never shows a confidence number. The `topologyMatch` step, which compares a sketch with the HELIX and SHEET records of a solved structure, does not depend on folding.

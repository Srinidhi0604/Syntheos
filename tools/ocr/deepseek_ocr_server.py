"""Minimal OpenAI-compatible OCR sidecar for the Syntheos Workpad.

Loads deepseek-ai/DeepSeek-OCR through transformers exactly as the model card
shows (trust_remote_code, flash_attention_2, bfloat16 on CUDA) and exposes:

  GET  /health                 -> {"status": "ok", "model": ..., "loaded": bool, "cuda": bool}
  POST /v1/chat/completions    -> OpenAI chat.completion with the OCR text

The request must carry one image as a data URI in an ``image_url`` content part
and may carry a ``text`` part used as the prompt (default "Free OCR."). The
prompt is prefixed with "<image>\\n" as on the model card.

Run:
  python tools/ocr/deepseek_ocr_server.py --host 127.0.0.1 --port 8000
Env fallbacks: OCR_HOST, OCR_PORT, OCR_MODEL, OCR_SIZE (tiny|small|base|large|gundam).

Requires an NVIDIA GPU with CUDA; see tools/ocr/README.md.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import os
import shutil
import tempfile
import threading
import time
import uuid
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

DEFAULT_MODEL = "deepseek-ai/DeepSeek-OCR"
DEFAULT_PROMPT = "Free OCR."

# Size presets from the model card.
SIZE_PRESETS: dict[str, dict[str, Any]] = {
    "tiny": {"base_size": 512, "image_size": 512, "crop_mode": False},
    "small": {"base_size": 640, "image_size": 640, "crop_mode": False},
    "base": {"base_size": 1024, "image_size": 1024, "crop_mode": False},
    "large": {"base_size": 1280, "image_size": 1280, "crop_mode": False},
    "gundam": {"base_size": 1024, "image_size": 640, "crop_mode": True},
}

app = FastAPI(title="Syntheos DeepSeek-OCR sidecar")

_state: dict[str, Any] = {
    "model_name": os.environ.get("OCR_MODEL", DEFAULT_MODEL),
    "size": os.environ.get("OCR_SIZE", "gundam").lower(),
    "model": None,
    "tokenizer": None,
}
_load_lock = threading.Lock()
_infer_lock = threading.Lock()


def _cuda_available() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _load_model() -> tuple[Any, Any]:
    """Load the model lazily on first use, as shown on the model card."""
    if _state["model"] is not None:
        return _state["model"], _state["tokenizer"]
    with _load_lock:
        if _state["model"] is not None:
            return _state["model"], _state["tokenizer"]
        try:
            import torch
            from transformers import AutoModel, AutoTokenizer
        except ImportError as exc:
            raise RuntimeError(
                "Missing dependencies. Install them with: "
                "pip install -r tools/ocr/requirements.txt "
                "(and flash-attn==2.7.3 --no-build-isolation). " + str(exc)
            ) from exc
        if not torch.cuda.is_available():
            raise RuntimeError(
                "CUDA is not available. DeepSeek-OCR needs an NVIDIA GPU with a "
                "CUDA build of torch (the model card tests torch 2.6.0 on CUDA 11.8). "
                "On a machine without a GPU, leave SYNTHEOS_OCR_URL unset and use "
                "typed labels on the Workpad, or point SYNTHEOS_OCR_URL at a remote GPU host."
            )
        model_name = _state["model_name"]
        tokenizer = AutoTokenizer.from_pretrained(model_name, trust_remote_code=True)
        model = AutoModel.from_pretrained(
            model_name,
            _attn_implementation="flash_attention_2",
            trust_remote_code=True,
            use_safetensors=True,
        )
        model = model.eval().cuda().to(torch.bfloat16)
        _state["model"], _state["tokenizer"] = model, tokenizer
        return model, tokenizer


def _extract(body: dict[str, Any]) -> tuple[bytes, str, str]:
    """Return (image bytes, file suffix, prompt) from an OpenAI chat request."""
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise HTTPException(status_code=400, detail="messages must be a non-empty list")
    image_url = None
    prompt = None
    for message in messages:
        if not isinstance(message, dict) or message.get("role") != "user":
            continue
        content = message.get("content")
        if isinstance(content, str):
            prompt = content
            continue
        if not isinstance(content, list):
            continue
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "image_url":
                value = part.get("image_url")
                image_url = value.get("url") if isinstance(value, dict) else value
            elif part.get("type") == "text" and isinstance(part.get("text"), str):
                prompt = part["text"]
    if not image_url or not isinstance(image_url, str):
        raise HTTPException(status_code=400, detail="no image_url content part found")
    if not image_url.startswith("data:") or "," not in image_url:
        raise HTTPException(status_code=400, detail="image_url must be a base64 data URI")
    header, data = image_url.split(",", 1)
    if ";base64" not in header:
        raise HTTPException(status_code=400, detail="image_url data URI must be base64")
    mime = header[5:].split(";", 1)[0].lower()
    suffix = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/webp": ".webp"}.get(mime, ".png")
    try:
        raw = base64.b64decode(data, validate=False)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="invalid base64 image") from exc
    if not raw:
        raise HTTPException(status_code=400, detail="empty image")
    prompt = (prompt or DEFAULT_PROMPT).strip() or DEFAULT_PROMPT
    if "<image>" not in prompt:
        prompt = "<image>\n" + prompt
    return raw, suffix, prompt


def _run_ocr(raw: bytes, suffix: str, prompt: str) -> str:
    model, tokenizer = _load_model()
    preset = SIZE_PRESETS.get(_state["size"], SIZE_PRESETS["gundam"])
    workdir = tempfile.mkdtemp(prefix="syntheos-ocr-")
    try:
        image_path = os.path.join(workdir, "input" + suffix)
        with open(image_path, "wb") as fh:
            fh.write(raw)
        out_dir = os.path.join(workdir, "out")
        with _infer_lock:
            # eval_mode=True makes model.infer return the decoded text
            # (see modeling_deepseekocr.py on the model repo).
            text = model.infer(
                tokenizer,
                prompt=prompt,
                image_file=image_path,
                output_path=out_dir,
                base_size=preset["base_size"],
                image_size=preset["image_size"],
                crop_mode=preset["crop_mode"],
                save_results=False,
                test_compress=False,
                eval_mode=True,
            )
        return (text or "").strip()
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "model": _state["model_name"],
        "size": _state["size"],
        "loaded": _state["model"] is not None,
        "cuda": _cuda_available(),
    }


@app.post("/v1/chat/completions")
def chat_completions(body: dict[str, Any]) -> JSONResponse:
    raw, suffix, prompt = _extract(body)
    try:
        text = _run_ocr(raw, suffix, prompt)
    except RuntimeError as exc:
        return JSONResponse(
            status_code=503,
            content={"error": {"message": str(exc), "type": "ocr_unavailable"}},
        )
    except Exception as exc:  # model or image errors
        return JSONResponse(
            status_code=500,
            content={"error": {"message": f"OCR failed: {exc}", "type": "ocr_error"}},
        )
    return JSONResponse(
        content={
            "id": "chatcmpl-" + uuid.uuid4().hex,
            "object": "chat.completion",
            "created": int(time.time()),
            "model": body.get("model") or _state["model_name"],
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": text},
                    "finish_reason": "stop",
                }
            ],
        }
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--host", default=os.environ.get("OCR_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("OCR_PORT", "8000")))
    parser.add_argument("--model", default=_state["model_name"])
    parser.add_argument("--size", default=_state["size"], choices=sorted(SIZE_PRESETS))
    args = parser.parse_args()
    _state["model_name"] = args.model
    _state["size"] = args.size
    if not _cuda_available():
        print(
            "WARNING: CUDA is not available. /health will answer, but OCR requests "
            "will return HTTP 503 until this runs on an NVIDIA GPU."
        )
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt requirements.lock ./
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && pip install --no-cache-dir -r requirements.lock && apt-get purge -y --auto-remove build-essential && rm -rf /var/lib/apt/lists/*
COPY main.py pipeline.py benchmarks.py compute_benchmark_pipeline.py agnes_judge.py esm_scorer.py functional_site_analysis.py protein_analysis.py request_ids.py ./
COPY models ./models
# Fetch the ESM-2 35M checkpoint (about 150 MB) at build time, so the first request does not wait on a download.
ENV TORCH_HOME=/app/torch-cache
RUN python -c "import esm_scorer; v=esm_scorer.score_mutation('MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ', 5, 'Y', 'A'); assert v is not None, esm_scorer._STATE['error']"
CMD ["python","-m","uvicorn","main:app","--host","0.0.0.0","--port","8000"]

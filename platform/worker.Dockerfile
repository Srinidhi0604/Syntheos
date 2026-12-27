FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt requirements.lock ./
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && pip install --no-cache-dir -r requirements.lock && apt-get purge -y --auto-remove build-essential && rm -rf /var/lib/apt/lists/*
COPY main.py pipeline.py benchmarks.py compute_benchmark_pipeline.py agnes_judge.py esm_scorer.py functional_site_analysis.py protein_analysis.py request_ids.py ./
CMD ["python","-m","uvicorn","main:app","--host","0.0.0.0","--port","8000"]

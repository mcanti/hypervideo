FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HOME=/models/huggingface TORCH_HOME=/models/torch OMP_NUM_THREADS=4
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY alignment/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir torch==2.6.0+cpu torchaudio==2.6.0+cpu --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r /app/requirements.txt \
 && pip install --no-cache-dir --no-deps whisperx==3.4.2
RUN python -c 'import torch, torchaudio, whisperx.alignment'
COPY scripts/align-narration.py /app/align_narration.py
COPY alignment/server.py /app/server.py
RUN useradd --uid 10001 --create-home aligner && mkdir -p /models && chown aligner:aligner /models
USER aligner
EXPOSE 8080
CMD ["python", "/app/server.py"]

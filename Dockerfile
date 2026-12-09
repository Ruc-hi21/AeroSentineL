# AeroSentinel consoles (Streamlit): one image, run twice by docker-compose.yml
#   dashboard: APP=app/streamlit_app.py PORT=8501   (user console)
#   admin:     APP=app/admin_app.py     PORT=8502   (model analyst)
# Trained models (models/v4), reports and sample files are baked into the image; nothing is trained here.

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    APP=app/streamlit_app.py \
    PORT=8501

# XGBoost needs the OpenMP runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first, so code changes do not reinstall them.
COPY requirements.txt .
RUN pip install --only-binary=:all: -r requirements.txt

COPY . .

# Run as an unprivileged user. /data holds the local past-records database (a volume in docker-compose.yml).
RUN useradd --create-home --uid 1000 aerosentinel \
    && mkdir -p /data \
    && chown -R aerosentinel /data /app/data
USER aerosentinel

EXPOSE 8501 8502

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/_stcore/health', timeout=4)"

CMD ["sh", "-c", "exec python -m streamlit run \"$APP\" --server.port=\"$PORT\" --server.address=0.0.0.0 --server.headless=true"]

# Non-root CPU-first Media Engine Runtime Image (FFmpeg + Python 3 + Pillow + Open-Source Fonts)
FROM python:3.12-slim-bookworm

ARG INSTALL_WHISPER=false

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        ffmpeg \
        fontconfig \
        fonts-dejavu-core \
        fonts-liberation \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir Pillow \
    && if [ "$INSTALL_WHISPER" = "true" ]; then \
         pip install --no-cache-dir faster-whisper; \
       fi \
    && groupadd --gid 10001 --system appuser \
    && useradd --uid 10001 --gid 10001 --system --home-dir /app --shell /usr/sbin/nologin appuser \
    && mkdir -p /app/media /app/backend/workspaces /tmp/cf_media_queue \
    && chown -R 10001:10001 /app /tmp/cf_media_queue

WORKDIR /app

COPY --chown=10001:10001 media /app/media

USER 10001:10001

ENTRYPOINT ["python3", "-m", "media"]
CMD ["templates"]

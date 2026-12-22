FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python-is-python3 python3 nodejs npm cargo ffmpeg coreutils && rm -rf /var/lib/apt/lists/*
USER 65534:65534
WORKDIR /work
ENV HOME=/tmp
ENTRYPOINT ["/usr/bin/timeout","-k","2","55"]

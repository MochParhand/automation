# Worker action tools

Enable tools by adding their names to an agent's `allowed_tools` JSON array. The worker accepts one JSON tool call or an `actions` array and runs at most eight calls per task. It supplies and checks the current `task_id` for workspace tools. Generated files are stored in `backend/workspaces/<task_id>/` and are available through `/api/v1/tasks/<task_id>/artifacts`.

`workspace_run_command` is off by default. Build the local image from the repository root with `docker build -t acc-command:local - < backend/Command.Dockerfile` on Linux, or `Get-Content -Raw backend/Command.Dockerfile | wsl -d Ubuntu -- docker build -t acc-command:local -` in PowerShell. Run the worker directly with ENABLE_WORKSPACE_COMMANDS=true and Docker available (Ubuntu WSL with /mnt drives on Windows). The Compose worker has no Docker socket and cannot launch commands. No host execution fallback.

Each invocation runs npm, npx, node, python, cargo or ffmpeg in a disposable container with only the task directory mounted at /work, no network, read-only root, unprivileged UID 65534, 512 MiB memory, one CPU, 64 processes and a 55 second timeout. UID 65534 must be able to write to the task directory. Dedicated media and upload tools remain separate.

`render_short_video` requires `ffmpeg` on `PATH`. It accepts `script`, `orientation` (`vertical` or `landscape`), `duration_seconds` (3–60), and optional `image_url` and `audio_url`. It writes `output.mp4`. Remote media downloads are capped at 25 MB each.

`youtube_upload` requires a video file no larger than 25 MB and one of these OAuth configurations in the worker environment:

- `YOUTUBE_ACCESS_TOKEN` with the `https://www.googleapis.com/auth/youtube.upload` scope; or
- `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` with that scope.

An API key alone cannot upload a video. Uploads default to `private` unless `privacy_status` is set to `unlisted` or `public`.

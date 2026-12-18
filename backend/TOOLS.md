# Worker action tools

Enable tools by adding their names to an agent's `allowed_tools` JSON array. The worker accepts one JSON tool call or an `actions` array and runs at most eight calls per task. It supplies and checks the current `task_id` for workspace tools. Generated files are stored in `backend/workspaces/<task_id>/` and are available through `/api/v1/tasks/<task_id>/artifacts`.

`workspace_run_command` accepts `command` (`npm`, `npx`, `node`, `python`, `cargo`, or `ffmpeg`) and an `args` string array. It runs with the task directory as its current directory, has a 60 second timeout, and captures up to 32 KB each of stdout and stderr. The command process is not an operating system security sandbox; enable this tool only for agents whose instructions and users you trust.

`render_short_video` requires `ffmpeg` on `PATH`. It accepts `script`, `orientation` (`vertical` or `landscape`), `duration_seconds` (3–60), and optional `image_url` and `audio_url`. It writes `output.mp4`. Remote media downloads are capped at 25 MB each.

`youtube_upload` requires a video file no larger than 25 MB and one of these OAuth configurations in the worker environment:

- `YOUTUBE_ACCESS_TOKEN` with the `https://www.googleapis.com/auth/youtube.upload` scope; or
- `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` with that scope.

An API key alone cannot upload a video. Uploads default to `private` unless `privacy_status` is set to `unlisted` or `public`.

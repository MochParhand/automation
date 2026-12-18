use super::{workspace_run_command::run_process, Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use shared::workspace;
use std::path::Path;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

pub struct RenderShortVideo {
    client: reqwest::Client,
}

fn wrap_script(script: &str, max_chars: usize) -> String {
    let mut lines = Vec::new();
    for raw_line in script.lines() {
        let mut current = String::new();
        for word in raw_line.split_whitespace() {
            if !current.is_empty() && current.chars().count() + 1 + word.chars().count() > max_chars
            {
                lines.push(current);
                current = word.to_owned();
            } else {
                if !current.is_empty() {
                    current.push(' ');
                }
                current.push_str(word);
            }
        }
        if !current.is_empty() {
            lines.push(current);
        }
    }
    lines.join("\n")
}

fn split_caption_chunks(script: &str) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();
    for ch in script.chars() {
        current.push(ch);
        if matches!(ch, '.' | '!' | '?' | '\n') {
            let trimmed = current.trim();
            if !trimmed.is_empty() {
                chunks.push(trimmed.to_owned());
            }
            current.clear();
        }
    }
    let rest = current.trim();
    if !rest.is_empty() {
        chunks.push(rest.to_owned());
    }
    if chunks.is_empty() {
        chunks.push(script.trim().to_owned());
    }
    // Keep at most 6 subtitle cards so FFmpeg filtergraph stays concise
    if chunks.len() > 6 {
        let mut merged = Vec::new();
        let group_size = (chunks.len() + 5) / 6;
        for group in chunks.chunks(group_size) {
            merged.push(group.join(" "));
        }
        merged
    } else {
        chunks
    }
}

fn extract_search_query(input: &Value, script: &str) -> String {
    if let Some(q) = input
        .get("visual_query")
        .or_else(|| input.get("topic"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return q.to_owned();
    }
    let stopwords = [
        "yang", "dan", "di", "ke", "dari", "untuk", "dengan", "ini", "itu", "yuk", "serunya",
        "penuh", "adalah", "bisa", "akan", "pada", "juga", "atau", "the", "and", "for", "with",
    ];
    let words: Vec<String> = script
        .split(|c: char| !c.is_alphanumeric())
        .map(|w| w.to_lowercase())
        .filter(|w| w.len() >= 3 && !stopwords.contains(&w.as_str()))
        .take(4)
        .collect();
    if words.is_empty() {
        "colorful abstract creative".to_owned()
    } else {
        words.join(" ")
    }
}

impl RenderShortVideo {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::builder()
                .user_agent("AICommandCenter/1.0")
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
        }
    }

    async fn download(&self, url: &str, destination: &Path) -> anyhow::Result<()> {
        let parsed = reqwest::Url::parse(url)?;
        if !["http", "https"].contains(&parsed.scheme()) {
            anyhow::bail!("media URL must be HTTP or HTTPS");
        }
        let mut response = self
            .client
            .get(parsed)
            .timeout(Duration::from_secs(20))
            .send()
            .await?
            .error_for_status()?;
        if response
            .content_length()
            .is_some_and(|size| size > 25_000_000)
        {
            anyhow::bail!("media exceeds 25 MB limit");
        }
        let mut file = tokio::fs::File::create(destination).await?;
        let mut downloaded = 0usize;
        while let Some(chunk) = response.chunk().await? {
            downloaded += chunk.len();
            if downloaded > 25_000_000 {
                anyhow::bail!("media exceeds 25 MB limit");
            }
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
        Ok(())
    }

    async fn fetch_fal_video(
        &self,
        api_key: &str,
        model: &str,
        prompt: &str,
        orientation: &str,
        destination: &Path,
    ) -> Result<String, String> {
        let aspect_ratio = if orientation == "landscape" {
            "16:9"
        } else {
            "9:16"
        };
        let submit_url = format!("https://queue.fal.run/{}", model.trim_start_matches('/'));
        let submit = self
            .client
            .post(&submit_url)
            .header("Authorization", format!("Key {}", api_key.trim()))
            .json(&json!({
                "prompt": prompt,
                "aspect_ratio": aspect_ratio,
            }))
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|e| format!("fal submit failed: {e}"))?;

        if !submit.status().is_success() {
            let status = submit.status();
            let text = submit.text().await.unwrap_or_default();
            return Err(format!(
                "fal HTTP {status}: {}",
                text.chars().take(240).collect::<String>()
            ));
        }
        let queued: Value = submit
            .json()
            .await
            .map_err(|e| format!("fal queue json error: {e}"))?;
        let status_url = queued
            .get("status_url")
            .and_then(Value::as_str)
            .ok_or_else(|| "fal response missing status_url".to_owned())?
            .to_owned();
        let response_url = queued
            .get("response_url")
            .and_then(Value::as_str)
            .ok_or_else(|| "fal response missing response_url".to_owned())?
            .to_owned();

        // Poll up to ~120s for video generation
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let st_resp = self
                .client
                .get(&status_url)
                .header("Authorization", format!("Key {}", api_key.trim()))
                .timeout(Duration::from_secs(15))
                .send()
                .await
                .map_err(|e| format!("fal poll failed: {e}"))?;
            let st_json: Value = st_resp
                .json()
                .await
                .map_err(|e| format!("fal poll json error: {e}"))?;
            let state = st_json
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("IN_PROGRESS");
            if state == "COMPLETED" {
                let final_resp = self
                    .client
                    .get(&response_url)
                    .header("Authorization", format!("Key {}", api_key.trim()))
                    .timeout(Duration::from_secs(20))
                    .send()
                    .await
                    .map_err(|e| format!("fal result fetch failed: {e}"))?;
                let result_json: Value = final_resp
                    .json()
                    .await
                    .map_err(|e| format!("fal result json error: {e}"))?;
                let video_url = result_json
                    .pointer("/video/url")
                    .or_else(|| result_json.pointer("/data/video/url"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| "fal result missing video.url".to_owned())?;
                self.download(video_url, destination)
                    .await
                    .map_err(|e| format!("fal video download failed: {e}"))?;
                return Ok(format!("fal:{model}"));
            }
            if state == "FAILED" {
                return Err(format!("fal generation failed: {st_json}"));
            }
        }
        Err("fal generation timed out".to_owned())
    }

    async fn fetch_pixabay_video(
        &self,
        api_key: &str,
        query: &str,
        destination: &Path,
    ) -> Option<String> {
        let mut url = reqwest::Url::parse("https://pixabay.com/api/videos/").ok()?;
        url.query_pairs_mut()
            .append_pair("key", api_key.trim())
            .append_pair("q", query)
            .append_pair("per_page", "5");
        let resp = self
            .client
            .get(url)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let body: Value = resp.json().await.ok()?;
        let hits = body.get("hits")?.as_array()?;
        for hit in hits {
            let vid_url = hit
                .pointer("/videos/medium/url")
                .or_else(|| hit.pointer("/videos/small/url"))
                .or_else(|| hit.pointer("/videos/large/url"))
                .and_then(Value::as_str);
            if let Some(u) = vid_url {
                if self.download(u, destination).await.is_ok() {
                    return Some(format!("pixabay:{u}"));
                }
            }
        }
        None
    }

    async fn fetch_openverse_image(&self, query: &str, destination: &Path) -> Option<String> {
        let mut url = reqwest::Url::parse("https://api.openverse.org/v1/images/").ok()?;
        url.query_pairs_mut()
            .append_pair("q", query)
            .append_pair("page_size", "5");
        let resp = self
            .client
            .get(url)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let body: Value = resp.json().await.ok()?;
        let results = body.get("results")?.as_array()?;
        for item in results {
            for field in ["url", "thumbnail"] {
                let Some(img_url) = item.get(field).and_then(Value::as_str) else {
                    continue;
                };
                if self.download(img_url, destination).await.is_ok() {
                    if tokio::fs::metadata(destination)
                        .await
                        .map(|m| m.len() > 2_000)
                        .unwrap_or(false)
                    {
                        return Some(img_url.to_owned());
                    }
                }
            }
        }
        None
    }

    async fn generate_edge_tts(&self, script: &str, directory: &Path, voice: &str) -> bool {
        let args = vec![
            "-m".to_owned(),
            "edge_tts".to_owned(),
            "--voice".to_owned(),
            voice.to_owned(),
            "--text".to_owned(),
            script.to_owned(),
            "--write-media".to_owned(),
            "source_audio.mp3".to_owned(),
        ];
        match run_process("python", &args, directory, Duration::from_secs(25)).await {
            Ok(out) if out.exit_code == Some(0) => {
                tokio::fs::metadata(directory.join("source_audio.mp3"))
                    .await
                    .map(|m| m.len() > 500)
                    .unwrap_or(false)
            }
            _ => false,
        }
    }

    async fn probe_audio_duration(&self, directory: &Path, filename: &str) -> Option<f64> {
        let args = vec![
            "-v".to_owned(),
            "error".to_owned(),
            "-show_entries".to_owned(),
            "format=duration".to_owned(),
            "-of".to_owned(),
            "default=noprint_wrappers=1:nokey=1".to_owned(),
            filename.to_owned(),
        ];
        let out = run_process("ffprobe", &args, directory, Duration::from_secs(10))
            .await
            .ok()?;
        if out.exit_code != Some(0) {
            return None;
        }
        out.stdout.trim().parse::<f64>().ok().filter(|d| *d > 0.5)
    }
}

#[async_trait]
impl Tool for RenderShortVideo {
    fn name(&self) -> &'static str {
        "render_short_video"
    }
    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[5].description
    }

    async fn execute(&self, input: &Value, context: &ToolContext) -> anyhow::Result<Value> {
        context.verify(input)?;
        let script = input
            .get("script")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| anyhow::anyhow!("script required"))?;
        if script.chars().count() > 500 {
            anyhow::bail!("script exceeds 500 characters");
        }
        let orientation = input
            .get("orientation")
            .and_then(Value::as_str)
            .unwrap_or("vertical");
        let (width, height) = match orientation {
            "vertical" => (720, 1280),
            "landscape" => (1280, 720),
            _ => anyhow::bail!("orientation must be vertical or landscape"),
        };
        let requested_duration = input
            .get("duration_seconds")
            .and_then(Value::as_u64)
            .unwrap_or(8);
        if !(3..=60).contains(&requested_duration) {
            anyhow::bail!("duration_seconds must be 3 to 60");
        }

        let directory = workspace::task_dir(context.task_id);
        tokio::fs::create_dir_all(&directory).await?;

        // 1. Visual background waterfall:
        //    Fal.ai Text-to-Video (FAL_KEY) -> Pixabay Stock Video (PIXABAY_API_KEY)
        //    -> explicit image_url -> Openverse free HD photo -> animated gradients fallback
        let video_path = workspace::resolve_file(context.task_id, "source_video.mp4", true)?;
        let image_path = workspace::resolve_file(context.task_id, "source_image.jpg", true)?;
        let mut has_video = false;
        let mut has_image = false;
        let mut visual_source = "animated_backdrop".to_owned();
        let mut visual_note: Option<String> = None;

        let query = extract_search_query(input, script);
        let fal_prompt = input
            .get("video_prompt")
            .or_else(|| input.get("visual_query"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(script);

        if let Ok(fal_key) = std::env::var("FAL_KEY") {
            if !fal_key.trim().is_empty() {
                let fal_model = input
                    .get("fal_model")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .or_else(|| std::env::var("FAL_VIDEO_MODEL").ok())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "fal-ai/ltx-video".to_owned());
                match self
                    .fetch_fal_video(&fal_key, &fal_model, fal_prompt, orientation, &video_path)
                    .await
                {
                    Ok(src) => {
                        has_video = true;
                        visual_source = src;
                    }
                    Err(err) => {
                        tracing::warn!(error = %err, "Fal.ai video generation failed; falling back");
                        visual_note = Some(err);
                    }
                }
            }
        }

        if !has_video {
            if let Ok(px_key) = std::env::var("PIXABAY_API_KEY") {
                if !px_key.trim().is_empty() {
                    if let Some(src) = self
                        .fetch_pixabay_video(&px_key, &query, &video_path)
                        .await
                    {
                        has_video = true;
                        visual_source = src;
                    }
                }
            }
        }

        if !has_video {
            if let Some(url) = input
                .get("image_url")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
            {
                if self.download(url, &image_path).await.is_ok() {
                    has_image = true;
                    visual_source = "image_url".to_owned();
                }
            }
        }
        if !has_video && !has_image {
            if let Some(found_url) = self.fetch_openverse_image(&query, &image_path).await {
                has_image = true;
                visual_source = format!("openverse:{found_url}");
            }
        }

        // 2. Audio voiceover: explicit audio_url -> free Indonesian Edge-TTS
        let mut audio_file: Option<String> = None;
        if let Some(url) = input
            .get("audio_url")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            let audio_path = workspace::resolve_file(context.task_id, "source_audio.mp3", true)?;
            if self.download(url, &audio_path).await.is_ok() {
                audio_file = Some("source_audio.mp3".to_owned());
            }
        } else {
            let voice = input
                .get("voice")
                .and_then(Value::as_str)
                .unwrap_or("id-ID-GadisNeural");
            if self.generate_edge_tts(script, &directory, voice).await {
                audio_file = Some("source_audio.mp3".to_owned());
            }
        }

        // Match video duration to narration length if TTS succeeded
        let duration_secs: f64 = if let Some(ref af) = audio_file {
            self.probe_audio_duration(&directory, af)
                .await
                .map(|d| (d + 0.8).clamp(3.0, 60.0))
                .unwrap_or(requested_duration as f64)
        } else {
            requested_duration as f64
        };
        let total_frames = (duration_secs * 24.0).ceil() as u64;

        // 3. Timed sentence-by-sentence subtitle files
        let chunks = split_caption_chunks(script);
        let max_chars = if orientation == "vertical" { 24 } else { 42 };
        let font_opt = if cfg!(windows) {
            "fontfile='C\\:/Windows/Fonts/arialbd.ttf':"
        } else {
            ""
        };
        let font_size = if orientation == "vertical" { 40 } else { 36 };
        let chunk_duration = duration_secs / (chunks.len() as f64);

        let mut drawtext_filters = Vec::new();
        for (idx, chunk) in chunks.iter().enumerate() {
            let file_name = format!("caption_{idx}.txt");
            let caption_path = workspace::resolve_file(context.task_id, &file_name, true)?;
            tokio::fs::write(&caption_path, wrap_script(chunk, max_chars)).await?;
            let start = idx as f64 * chunk_duration;
            let end = (idx + 1) as f64 * chunk_duration;
            drawtext_filters.push(format!(
                "drawtext={font_opt}textfile={file_name}:fontcolor=white:fontsize={font_size}:line_spacing=12:x=(w-text_w)/2:y=h*0.72-(text_h/2):box=1:boxcolor=black@0.65:boxborderw=22:enable='between(t,{start:.2},{end:.2})'"
            ));
        }

        // 4. Build FFmpeg pipeline: Ken Burns zoompan + dark bottom vignette + timed subtitles
        let mut args: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error"]
            .into_iter()
            .map(str::to_owned)
            .collect();

        let base_filter = if has_video {
            args.extend(
                ["-stream_loop", "-1", "-i", "source_video.mp4"]
                    .into_iter()
                    .map(str::to_owned),
            );
            format!(
                "scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},fps=24,format=yuv420p"
            )
        } else if has_image {
            args.extend(["-i", "source_image.jpg"].into_iter().map(str::to_owned));
            format!(
                "scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},zoompan=z='min(zoom+0.001,1.18)':d={total_frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={width}x{height}:fps=24,format=yuv420p"
            )
        } else {
            args.extend(
                [
                    "-f",
                    "lavfi",
                    "-i",
                    &format!(
                        "gradients=s={width}x{height}:c0=0x0f172a:c1=0x1e3a8a:c2=0x0e7490:nb_colors=3:speed=0.015:r=24:d={duration_secs:.2}"
                    ),
                ]
                .into_iter()
                .map(str::to_owned),
            );
            "format=yuv420p".to_owned()
        };

        if let Some(ref af) = audio_file {
            args.extend(["-i".to_owned(), af.clone()]);
        }

        let filter_chain = format!("{base_filter},{}", drawtext_filters.join(","));
        args.extend([
            "-vf".into(),
            filter_chain,
            "-t".into(),
            format!("{duration_secs:.2}"),
            "-map".into(),
            "0:v:0".into(),
        ]);

        if audio_file.is_some() {
            args.extend(
                ["-map", "1:a:0", "-c:a", "aac", "-b:a", "128k"]
                    .into_iter()
                    .map(str::to_owned),
            );
        }

        args.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "24",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                "output.mp4",
            ]
            .into_iter()
            .map(str::to_owned),
        );

        let output = run_process("ffmpeg", &args, &directory, Duration::from_secs(60))
            .await
            .map_err(|error| anyhow::anyhow!("ffmpeg unavailable or failed to start: {error}"))?;
        if output.exit_code != Some(0) {
            anyhow::bail!(
                "ffmpeg render failed: {}",
                output.stderr.chars().take(500).collect::<String>()
            );
        }

        let file = workspace::resolve_file(context.task_id, "output.mp4", false)?;
        let metadata = tokio::fs::metadata(file).await?;
        Ok(json!({
            "name": "output.mp4",
            "size_bytes": metadata.len(),
            "mime_type": "video/mp4",
            "duration_seconds": duration_secs.round() as u64,
            "orientation": orientation,
            "has_voiceover": audio_file.is_some(),
            "visual_source": visual_source,
            "visual_note": visual_note,
            "download_url": format!("/api/v1/tasks/{}/artifacts/output.mp4", context.task_id)
        }))
    }
}

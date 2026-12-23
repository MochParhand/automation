use anyhow::{ensure, Context};
use serde_json::{json, Value};
use shared::{secrets::sha256_hex, workspace};
use std::path::{Path, PathBuf};
use tokio::{fs, process::Command};
use uuid::Uuid;

const MEDIA_LIMIT: u64 = 8 * 1024 * 1024;

async fn artifact(task: Uuid, name: &str, path: &Path, mime: &str) -> anyhow::Result<Value> {
    let size = fs::metadata(path).await?.len();
    ensure!(
        size > 0 && size <= MEDIA_LIMIT,
        "Ukuran media sintetis di luar batas"
    );
    let bytes = fs::read(path).await?;
    Ok(
        json!({"task_id":task,"name":name,"size_bytes":size,"mime_type":mime,"sha256":sha256_hex(&bytes)}),
    )
}

pub(super) async fn verified(value: &Value) -> anyhow::Result<PathBuf> {
    let task: Uuid = value["task_id"]
        .as_str()
        .context("ID artefak tidak tersedia")?
        .parse()?;
    let name = value["name"]
        .as_str()
        .context("Nama artefak tidak tersedia")?;
    let path = workspace::resolve_file(task, name, false)?;
    let actual = artifact(task, name, &path, value["mime_type"].as_str().unwrap_or("")).await?;
    ensure!(
        actual["sha256"] == value["sha256"] && actual["size_bytes"] == value["size_bytes"],
        "Artefak berbeda dari snapshot"
    );
    Ok(path)
}

pub(super) async fn voice_over(task: Uuid, claim: Uuid) -> anyhow::Result<Value> {
    let name = format!("voice-{claim}.wav");
    let path = workspace::resolve_file(task, &name, true)?;
    let samples = 16_000 * 2;
    let data_size = samples * 2;
    let mut wav = Vec::with_capacity(44 + data_size as usize);
    wav.extend(b"RIFF");
    wav.extend((36u32 + data_size).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(16_000u32.to_le_bytes());
    wav.extend(32_000u32.to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend(b"data");
    wav.extend(data_size.to_le_bytes());
    wav.resize(44 + data_size as usize, 0);
    fs::write(&path, wav).await?;
    Ok(
        json!({"voice":"synthetic_silence","duration_seconds":2,"artifact":artifact(task,&name,&path,"audio/wav").await?}),
    )
}

pub(super) async fn render(task: Uuid, claim: Uuid, input: &Value) -> anyhow::Result<Value> {
    let audio = verified(input).await?;
    let name = format!("render-{claim}.mp4");
    let path = workspace::resolve_file(task, &name, true)?;
    let status = Command::new("ffmpeg")
        .kill_on_drop(true)
        .args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x234570:s=360x640:r=24:d=2",
            "-protocol_whitelist",
            "file",
            "-f",
            "wav",
            "-i",
        ])
        .arg(audio)
        .args([
            "-t",
            "2",
            "-threads",
            "1",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
        ])
        .arg(&path)
        .status()
        .await
        .context("FFmpeg tidak dapat dijalankan")?;
    ensure!(status.success(), "FFmpeg gagal merender fixture");
    Ok(json!({"duration_seconds":2,"width":360,"height":640,
        "artifact":artifact(task,&name,&path,"video/mp4").await?}))
}

pub(super) async fn quality(input: &Value) -> anyhow::Result<Value> {
    let path = verified(input).await?;
    let output = Command::new("ffprobe")
        .kill_on_drop(true)
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .await
        .context("FFprobe tidak dapat dijalankan")?;
    ensure!(
        output.status.success(),
        "FFprobe tidak dapat membaca render"
    );
    let facts: Value = serde_json::from_slice(&output.stdout)?;
    let streams = facts["streams"]
        .as_array()
        .context("Render tidak memiliki stream")?;
    let video = streams
        .iter()
        .find(|stream| stream["codec_type"] == "video")
        .context("Stream video tidak tersedia")?;
    let audio = streams.iter().any(|stream| stream["codec_type"] == "audio");
    let duration = facts["format"]["duration"]
        .as_str()
        .and_then(|value| value.parse::<f64>().ok())
        .unwrap_or_default();
    ensure!(
        video["width"] == 360 && video["height"] == 640 && audio && (1.9..=2.1).contains(&duration),
        "Render tidak memenuhi format vertikal, audio, atau durasi"
    );
    Ok(
        json!({"passed":true,"duration_seconds":duration,"width":360,"height":640,"audio":audio,
        "sha256":input["sha256"]}),
    )
}

# Panduan Template Video (`TEMPLATES.md`)

Seluruh template berada di folder `media/templates/*.json` dan dapat diubah atau ditambah tanpa menyentuh source code Python maupun Rust.

## Daftar Template Bawaan

| ID | Nama | Transisi Default | Gerakan Default | Intro / Outro | Karakteristik |
| --- | --- | --- | --- | --- | --- |
| `educational` | Educational | `fade` (0.35s) | `zoom_in` | Ya / Ya | Latar biru gelap `#0F172A`, aksen cyan `#38BDF8`, subtitle jelas dengan CTA simpan |
| `facts` | Facts | `wipeleft` (0.30s) | `pan_right` | Tidak / Tidak | Ritme cepat, subtitle kuning kontras `#FEF08A`, aksen amber |
| `storytelling` | Storytelling | `dissolve` (0.45s) | `zoom_out` | Ya / Ya | Transisi sinematik halus, aksen violet `#A78BFA`, fade audio lebih panjang |
| `motivation` | Motivation | `fade` (0.35s) | `zoom_in` | Tidak / Ya | Tipografi tebal berukuran besar (`60px`), aksen merah `#EF4444` |
| `product_review` | Product Review | `slideright` (0.30s) | `pan_left` | Ya / Ya | Nuansa emerald `#10B981`, musik latar lembut (`0.14`) |
| `news_summary` | News Summary | `slideleft` (0.25s) | `static` | Ya / Tidak | Gaya editorial tegas, pembuka headline cepat, rasio BGM rendah (`0.12`) |

## Cara Menambah atau Mengubah Template

1. Salin salah satu file di `media/templates/`, misalnya `educational.json` → `podcast_clip.json`.
2. Sesuaikan warna (`colors.*`), ukuran huruf (`typography.*`), volume BGM (`audio.bgm_volume`), serta `intro` / `outro`.
3. Panggil di input JSON melalui `"template": "podcast_clip"`, path file `"template": "./custom.json"`, atau objek override inline:

```json
"template": {
  "base_template": "educational",
  "audio": { "bgm_volume": 0.10 },
  "outro": { "enabled": true, "cta_text": "Klik tautan profil" }
}
```

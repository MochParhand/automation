# Lisensi & Resolusi Font

Mesin media mengutamakan font open-source bebas distribusi komersial tanpa royalti:

- **Linux / Docker (`docker/media/Dockerfile`):** menginstal `fonts-dejavu-core` (lisensi Bitstream Vera / Arev permissive) dan `fonts-liberation` (SIL Open Font License 1.1) melalui `fontconfig`.
- **Windows lokal:** menggunakan `resolve_font_name_and_file()` pada `media/engine/config.py` untuk memilih font dari direktori ini (`media/assets/fonts/*.ttf` bila diletakkan secara opsional) atau font sistem lokal (`Segoe UI`, `Arial`, `DejaVu Sans`).

Bila menambahkan file `.ttf`/`.otf` kustom ke folder ini (misalnya *Inter*, *Plus Jakarta Sans*, atau *Roboto* berlisensi SIL OFL 1.1 / Apache 2.0), sertakan pula berkas `LICENSE.txt` masing-masing di sini dan perbarui `typography.font_name` pada JSON template.

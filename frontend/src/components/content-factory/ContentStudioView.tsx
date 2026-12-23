import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clapperboard, Loader2, Sparkles } from 'lucide-react';
import type {
  ApprovalMode,
  ContentFactorySourceStatus,
  ContentPlatform,
  IntegrationAccount,
  StudioProjectInput,
  SubtitleMode,
} from '../../types/contentFactory';
import { DEFAULT_TIMEZONE, estimateStudioCostUsd } from '../../lib/contentFactoryApi';
import { formatUsd } from '../../lib/format';
import { DataModeBanner, platformLabel, ServiceLogo } from './ServiceLogos';

interface ContentStudioViewProps {
  readOnly: boolean;
  source: ContentFactorySourceStatus;
  integrations: IntegrationAccount[];
  onCreateProject: (input: StudioProjectInput) => Promise<void>;
  onOpenIntegrations: () => void;
  onOpenMonitor: () => void;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}

const CATEGORIES = [
  'Edukasi',
  'Bisnis & FinOps',
  'Berita & Tren',
  'Tutorial Singkat',
  'Review Produk',
  'Hiburan',
  'Motivasi',
];

const LANGUAGES = [
  'Bahasa Indonesia',
  'English',
  'Campuran Indonesia - English',
  'Bahasa Jawa',
  'Bahasa Melayu',
];

const DURATIONS = [
  { value: 15, label: '15 detik (Micro Short)' },
  { value: 30, label: '30 detik (Short Cepat)' },
  { value: 45, label: '45 detik (Standar Reels/Shorts)' },
  { value: 60, label: '60 detik (Penjelasan Lengkap)' },
  { value: 90, label: '90 detik (Storytelling)' },
  { value: 180, label: '3 menit (Mini Explainer)' },
];

const NARRATION_STYLES = [
  'Informatif Ringkas',
  'Storytelling',
  'Persuasif',
  'Santai Percakapan',
  'Listicle Cepat',
  'Dokumenter',
];

const VISUAL_STYLES = [
  'Stock Video Dinamis',
  'Sinematik Modern',
  'Motion Graphics Minimalis',
  'Faceless B-Roll',
  'Editorial Bersih',
];

const VOICE_TYPES = [
  'Wanita Hangat — Google TTS (id-ID Neural2)',
  'Pria Profesional — Google TTS (id-ID Neural2)',
  'Narator Ekspresif — ElevenLabs',
  'Santai Natural — ElevenLabs',
];

const VIDEO_TEMPLATES = [
  'Vertikal 9:16 Reels / Shorts',
  'Vertikal 9:16 Split Caption',
  'Lanskap 16:9 YouTube',
  'Persegi 1:1 Feed',
];

const BACKGROUND_MUSIC_OPTIONS = [
  'Lo-Fi Fokus',
  'Corporate Ringan',
  'Upbeat Modern',
  'Ambient Sinematik',
  'Tanpa Musik',
];

const PLATFORMS: ContentPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];

export function ContentStudioView({
  readOnly,
  source,
  integrations,
  onCreateProject,
  onOpenIntegrations,
  onOpenMonitor,
  onSwitchToDemo,
  onSwitchToLive,
}: ContentStudioViewProps) {
  const [projectName, setProjectName] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [targetAudience, setTargetAudience] = useState('Profesional muda 22-35 tahun di Indonesia');
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [videoCount, setVideoCount] = useState(3);
  const [durationSeconds, setDurationSeconds] = useState(45);
  const [narrationStyle, setNarrationStyle] = useState(NARRATION_STYLES[0]);
  const [visualStyle, setVisualStyle] = useState(VISUAL_STYLES[0]);
  const [voiceType, setVoiceType] = useState(VOICE_TYPES[0]);
  const [videoTemplate, setVideoTemplate] = useState(VIDEO_TEMPLATES[0]);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('word_highlight');
  const [backgroundMusic, setBackgroundMusic] = useState(BACKGROUND_MUSIC_OPTIONS[0]);
  const [platforms, setPlatforms] = useState<ContentPlatform[]>(['youtube', 'tiktok']);
  const [scheduleAt, setScheduleAt] = useState('2026-12-27T19:00');
  const [costLimitUsd, setCostLimitUsd] = useState(2.5);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('before_publish');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  const estimatedCost = useMemo(
    () =>
      estimateStudioCostUsd({
        video_count: videoCount,
        duration_seconds: durationSeconds,
        voice_type: voiceType,
      }),
    [videoCount, durationSeconds, voiceType],
  );

  const overBudget = estimatedCost > costLimitUsd;

  const missingPlatforms = useMemo(
    () =>
      platforms.filter(
        (p) => !integrations.some((acc) => acc.id === p && acc.status === 'connected'),
      ),
    [platforms, integrations],
  );

  const togglePlatform = (platform: ContentPlatform) => {
    setPlatforms((curr) =>
      curr.includes(platform) ? curr.filter((p) => p !== platform) : [...curr, platform],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;
    setFormError(null);
    setCreatedBanner(null);

    if (!projectName.trim()) {
      setFormError('Nama project wajib diisi.');
      return;
    }
    if (!targetAudience.trim()) {
      setFormError('Target audiens wajib diisi.');
      return;
    }
    if (platforms.length === 0) {
      setFormError('Pilih minimal satu platform tujuan.');
      return;
    }
    if (!Number.isFinite(costLimitUsd) || costLimitUsd <= 0) {
      setFormError('Batas biaya harus lebih besar dari $0.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateProject({
        project_name: projectName.trim(),
        category,
        target_audience: targetAudience.trim(),
        language,
        video_count: Math.max(1, Math.min(20, Math.round(videoCount))),
        duration_seconds: durationSeconds,
        narration_style: narrationStyle,
        visual_style: visualStyle,
        voice_type: voiceType,
        video_template: videoTemplate,
        subtitle_mode: subtitleMode,
        background_music: backgroundMusic,
        platforms,
        schedule_at: scheduleAt,
        timezone: DEFAULT_TIMEZONE,
        cost_limit_usd: Number(costLimitUsd.toFixed(2)),
        approval_mode: approvalMode,
      });
      setCreatedBanner(`Project "${projectName.trim()}" berhasil masuk antrean produksi.`);
      setProjectName('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal membuat project produksi baru.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <DataModeBanner
          source={source}
          onSwitchToDemo={onSwitchToDemo}
          onSwitchToLive={onSwitchToLive}
        />

        {createdBanner && (
          <div
            role="status"
            className="neu-raised flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
          >
            <span className="flex items-center gap-2 font-medium text-neu-emerald">
              <CheckCircle2 className="h-4 w-4" />
              {createdBanner}
            </span>
            <button
              type="button"
              onClick={onOpenMonitor}
              className="neu-btn-sm rounded-lg px-3 py-1.5 font-mono text-[11px] font-semibold text-neu-accent"
            >
              Buka Production Monitor
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5" aria-label="Formulir Content Studio">
          {/* Section 1: Identitas Project & Audiens */}
          <section className="neu-raised space-y-4 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 border-b neu-divider pb-3">
              <div className="flex items-center gap-2">
                <Clapperboard className="h-4 w-4 text-neu-accent" />
                <h2 className="text-sm font-bold text-neu-primary">Brief Project Konten</h2>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-neu-muted">
                Zona waktu default: {DEFAULT_TIMEZONE} (WIB)
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="cf-project-name" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Nama project
                </label>
                <input
                  id="cf-project-name"
                  type="text"
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="Mis. Seri Edukasi AI untuk UMKM"
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label htmlFor="cf-category" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Kategori konten
                </label>
                <select
                  id="cf-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-audience" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Target audiens
                </label>
                <input
                  id="cf-audience"
                  type="text"
                  required
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  placeholder="Mis. Pemilik bisnis kecil & kreator pemula"
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label htmlFor="cf-language" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Bahasa
                </label>
                <select
                  id="cf-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-video-count" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Jumlah video
                </label>
                <input
                  id="cf-video-count"
                  type="number"
                  min={1}
                  max={20}
                  value={videoCount}
                  onChange={(e) => setVideoCount(Math.max(1, Number(e.target.value) || 1))}
                  className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                />
              </div>

              <div>
                <label htmlFor="cf-duration" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Durasi
                </label>
                <select
                  id="cf-duration"
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {DURATIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* Section 2: Gaya Produksi, Audio & Visual */}
          <section className="neu-raised space-y-4 rounded-xl p-5">
            <h3 className="border-b neu-divider pb-2.5 text-sm font-bold text-neu-primary">
              Gaya Narasi, Visual, Suara & Template
            </h3>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="cf-narration-style" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Gaya narasi
                </label>
                <select
                  id="cf-narration-style"
                  value={narrationStyle}
                  onChange={(e) => setNarrationStyle(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {NARRATION_STYLES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-visual-style" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Gaya visual
                </label>
                <select
                  id="cf-visual-style"
                  value={visualStyle}
                  onChange={(e) => setVisualStyle(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {VISUAL_STYLES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-voice-type" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Jenis suara
                </label>
                <select
                  id="cf-voice-type"
                  value={voiceType}
                  onChange={(e) => setVoiceType(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {VOICE_TYPES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-video-template" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Template video
                </label>
                <select
                  id="cf-video-template"
                  value={videoTemplate}
                  onChange={(e) => setVideoTemplate(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {VIDEO_TEMPLATES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-subtitle" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Subtitle
                </label>
                <select
                  id="cf-subtitle"
                  value={subtitleMode}
                  onChange={(e) => setSubtitleMode(e.target.value as SubtitleMode)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="word_highlight">Aktif — Sorot Kata per Kata</option>
                  <option value="bottom_line">Aktif — Baris Bawah Standar</option>
                  <option value="off">Nonaktif</option>
                </select>
              </div>

              <div>
                <label htmlFor="cf-bg-music" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Background music
                </label>
                <select
                  id="cf-bg-music"
                  value={backgroundMusic}
                  onChange={(e) => setBackgroundMusic(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {BACKGROUND_MUSIC_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* Section 3: Distribusi, Jadwal, Batas Biaya & Mode Approval */}
          <section className="neu-raised space-y-4 rounded-xl p-5">
            <h3 className="border-b neu-divider pb-2.5 text-sm font-bold text-neu-primary">
              Distribusi, Jadwal Posting, Batas Biaya & Approval
            </h3>

            <div>
              <span className="mb-2 block text-xs font-medium text-neu-primary">
                Platform tujuan
              </span>
              <div className="flex flex-wrap gap-2">
                {PLATFORMS.map((platform) => {
                  const selected = platforms.includes(platform);
                  const connected = integrations.some(
                    (acc) => acc.id === platform && acc.status === 'connected',
                  );
                  return (
                    <button
                      key={platform}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => togglePlatform(platform)}
                      className={`neu-btn-sm inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium ${
                        selected ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                      }`}
                    >
                      <ServiceLogo id={platform} className="h-4 w-4" />
                      <span>{platformLabel(platform)}</span>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          connected ? 'led-emerald' : 'led-off'
                        }`}
                        title={connected ? 'Terhubung' : 'Belum terhubung'}
                      />
                    </button>
                  );
                })}
              </div>
              {missingPlatforms.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neu-amber">
                  <span>
                    Akun belum terhubung untuk: {missingPlatforms.map(platformLabel).join(', ')}.
                    Video tetap bisa diproduksi sebagai draft.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenIntegrations}
                    className="font-semibold underline"
                  >
                    Buka Integrasi Akun
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="cf-schedule-at" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Jadwal posting ({DEFAULT_TIMEZONE})
                </label>
                <input
                  id="cf-schedule-at"
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                />
              </div>

              <div>
                <label htmlFor="cf-cost-limit" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Batas biaya (USD)
                </label>
                <input
                  id="cf-cost-limit"
                  type="number"
                  min={0.1}
                  step={0.1}
                  value={costLimitUsd}
                  onChange={(e) => setCostLimitUsd(Number(e.target.value) || 0)}
                  className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                />
                <p className={`mt-1 font-mono text-[11px] ${overBudget ? 'text-neu-rose' : 'text-neu-secondary'}`}>
                  Estimasi produksi: {formatUsd(estimatedCost)}
                </p>
              </div>

              <div>
                <label htmlFor="cf-approval-mode" className="mb-1.5 block text-xs font-medium text-neu-primary">
                  Mode approval
                </label>
                <select
                  id="cf-approval-mode"
                  value={approvalMode}
                  onChange={(e) => setApprovalMode(e.target.value as ApprovalMode)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="before_publish">Persetujuan Sebelum Publikasi (Disarankan)</option>
                  <option value="manual_per_stage">Persetujuan Manual per Tahap</option>
                  <option value="auto_verified">Otomatis Setelah Quality Control</option>
                </select>
              </div>
            </div>

            {overBudget && (
              <div className="neu-inset flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs text-neu-amber">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Estimasi biaya ({formatUsd(estimatedCost)}) melebihi batas biaya ({formatUsd(costLimitUsd)}).
                  Kurangi jumlah video/durasi atau naikkan batas biaya sebelum memulai.
                </span>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-red-300/60 bg-red-50/80 px-3.5 py-2.5 text-xs text-neu-rose dark:border-red-900/60 dark:bg-red-950/30"
              >
                {formError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t neu-divider pt-4">
              <p className="text-xs text-neu-muted">
                Pipeline akan berjalan 10 tahap dari Riset hingga Publishing dengan log aman.
              </p>
              <button
                type="submit"
                disabled={readOnly || submitting || overBudget}
                className="neu-btn-sm inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold text-neu-accent"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {submitting ? 'Membuat Pipeline...' : 'Mulai Produksi Konten'}
              </button>
            </div>
          </section>
        </form>
      </div>
    </div>
  );
}

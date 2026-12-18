import { useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Command,
  GitBranch,
  Layers3,
  Menu,
  MessageCircleMore,
  Play,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  X,
} from 'lucide-react';
import './landing.css';

interface LandingPageProps {
  onOpenApp: () => void;
}

const features = [
  {
    icon: MessageCircleMore,
    title: 'Ruang kerja bersama',
    description: 'Beri instruksi dan ikuti hasil setiap agen dalam satu percakapan yang mudah dibaca.',
    tone: 'mint',
  },
  {
    icon: Bot,
    title: 'Agen sesuai peran',
    description: 'Buat agen untuk konten, riset, atau pekerjaan teknis dengan instruksi dan alat masing-masing.',
    tone: 'blue',
  },
  {
    icon: GitBranch,
    title: 'Alur kerja berantai',
    description: 'Teruskan hasil yang disetujui ke agen berikutnya untuk menyelesaikan pekerjaan bertahap.',
    tone: 'peach',
  },
  {
    icon: Clock3,
    title: 'Berjalan terjadwal',
    description: 'Jadwalkan tugas rutin agar worker dapat memprosesnya sepanjang hari.',
    tone: 'purple',
  },
  {
    icon: Layers3,
    title: 'Pilih model AI',
    description: 'Hubungkan Gemini, OpenAI, Claude, atau layanan kompatibel sesuai kebutuhan.',
    tone: 'yellow',
  },
  {
    icon: CircleDollarSign,
    title: 'Biaya terlihat jelas',
    description: 'Pantau token, perkiraan biaya, dan anggaran setiap divisi dari satu tempat.',
    tone: 'mint',
  },
];

const steps = [
  { number: '01', title: 'Buat divisi', detail: 'Pisahkan pekerjaan berdasarkan tim atau tujuan.', icon: Layers3 },
  { number: '02', title: 'Atur agen', detail: 'Tentukan peran, model AI, dan alat yang boleh dipakai.', icon: Bot },
  { number: '03', title: 'Kirim tugas', detail: 'Tuliskan arahan lewat ruang chat divisi.', icon: MessageCircleMore },
  { number: '04', title: 'Tinjau hasil', detail: 'Setujui, minta revisi, atau tolak hasil agen.', icon: CheckCircle2 },
  { number: '05', title: 'Lanjut otomatis', detail: 'Jalankan agen berikutnya atau tugas terjadwal.', icon: Sparkles },
];

const questions = [
  {
    question: 'Apa yang bisa saya lakukan dengan AI Command Center?',
    answer: 'Anda dapat mengelola divisi dan agen AI, memberi tugas, meninjau hasil, mengatur jadwal, dan memantau biaya pemakaian model AI.',
  },
  {
    question: 'Apakah saya bisa memilih penyedia model AI sendiri?',
    answer: 'Ya. Anda dapat menambahkan penyedia dan model yang didukung, lalu menentukan penyedia utama dan cadangan untuk tiap agen.',
  },
  {
    question: 'Apakah hasil agen langsung dijalankan?',
    answer: 'Hasil tugas masuk ke tahap persetujuan. Anda dapat menyetujui, meminta revisi, atau menolak hasil sebelum alur berlanjut.',
  },
  {
    question: 'Apakah dashboard dapat dibuka di ponsel?',
    answer: 'Ya. Dashboard dirancang responsif dan dapat dipasang sebagai aplikasi web progresif pada perangkat yang mendukung.',
  },
];

export function LandingPage({ onOpenApp }: LandingPageProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [openQuestion, setOpenQuestion] = useState<number | null>(0);

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <a className="landing-brand" href="#beranda" onClick={closeMenu} aria-label="AI Command Center beranda">
            <span className="landing-brand-symbol"><Command size={23} strokeWidth={2.8} /></span>
            <span>AI Command <b>Center</b></span>
          </a>
          <nav className={menuOpen ? 'landing-links is-open' : 'landing-links'} aria-label="Navigasi utama">
            <a href="#manfaat" onClick={closeMenu}>Manfaat</a>
            <a href="#fitur" onClick={closeMenu}>Fitur</a>
            <a href="#cara" onClick={closeMenu}>Cara Kerja</a>
            <a href="#faq" onClick={closeMenu}>FAQ</a>
          </nav>
          <div className="landing-nav-actions">
            <button className="landing-button landing-button-primary landing-nav-cta" onClick={onOpenApp}>
              Buka Dashboard <ArrowRight size={17} />
            </button>
            <button className="landing-menu-button" type="button" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'} aria-expanded={menuOpen}>
              {menuOpen ? <X size={23} /> : <Menu size={23} />}
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="landing-hero" id="beranda">
          <div className="landing-container landing-hero-grid">
            <div className="landing-hero-copy">
              <span className="landing-eyebrow"><Sparkles size={15} /> Ruang kerja AI dalam satu tempat</span>
              <h1>Kerja bareng <span>agen AI</span> jadi lebih mudah.</h1>
              <p>Kelola tim AI, jalankan tugas, dan tinjau setiap hasil dari satu pusat kendali yang nyaman dipakai di desktop maupun ponsel.</p>
              <div className="landing-hero-actions">
                <button className="landing-button landing-button-primary" onClick={onOpenApp}>Mulai Sekarang <ArrowRight size={19} /></button>
                <a className="landing-button landing-button-outline" href="#cara"><Play size={17} fill="currentColor" /> Lihat Cara Kerja</a>
              </div>
              <div className="landing-hero-note"><span className="landing-note-check"><Check size={13} /></span> Atur agen, tugas, dan biaya dalam satu dashboard</div>
            </div>
            <div className="landing-hero-art" aria-label="Ilustrasi alur kerja agen AI">
              <div className="landing-orbit landing-orbit-one" />
              <div className="landing-orbit landing-orbit-two" />
              <div className="landing-illustration-card landing-illustration-main">
                <div className="landing-illustration-header"><span className="landing-mini-logo"><Command size={16} /></span><strong>Ruang Konten</strong><span className="landing-online-dot" /></div>
                <div className="landing-illustration-message"><span className="landing-avatar avatar-blue"><Bot size={17} /></span><span><b>Agen Riset</b><small>Rangkuman ide konten siap ditinjau.</small></span></div>
                <div className="landing-illustration-message"><span className="landing-avatar avatar-green"><WandSparkles size={17} /></span><span><b>Agen Penulis</b><small>Draft pertama selesai dibuat.</small></span></div>
                <div className="landing-illustration-status"><CheckCircle2 size={15} /> Menunggu persetujuan</div>
              </div>
              <div className="landing-floating-card landing-floating-top"><span className="landing-floating-icon mint"><Layers3 size={18} /></span><span><strong>3 model AI</strong><small>Siap dihubungkan</small></span></div>
              <div className="landing-floating-card landing-floating-bottom"><span className="landing-floating-icon peach"><BellRing size={18} /></span><span><strong>Tugas selesai</strong><small>Notifikasi terkirim</small></span></div>
              <span className="landing-spark landing-spark-one">✦</span><span className="landing-spark landing-spark-two">✦</span>
            </div>
          </div>
          <div className="landing-hero-wave" />
        </section>

        <section className="landing-proof">
          <div className="landing-container landing-proof-grid">
            <div><span className="landing-proof-icon"><Bot size={22} /></span><strong>Agen AI fleksibel</strong><small>Peran sesuai kebutuhan</small></div>
            <div><span className="landing-proof-icon"><Clock3 size={22} /></span><strong>Worker 24/7</strong><small>Tugas berjalan terjadwal</small></div>
            <div><span className="landing-proof-icon"><ShieldCheck size={22} /></span><strong>Tinjauan hasil</strong><small>Setujui sebelum lanjut</small></div>
            <div><span className="landing-proof-icon"><CircleDollarSign size={22} /></span><strong>Biaya terpantau</strong><small>Pemakaian lebih jelas</small></div>
          </div>
        </section>

        <section className="landing-section landing-benefits" id="manfaat">
          <div className="landing-container">
            <div className="landing-section-heading"><span className="landing-kicker">KENAPA AI COMMAND CENTER?</span><h2>Satu tempat untuk kerja<br /><span>lebih tertata.</span></h2><p>Dari ide pertama sampai hasil akhir, semua langkah tim AI Anda dapat diikuti dengan jelas.</p></div>
            <div className="landing-benefit-grid">
              <article className="landing-benefit-large"><div className="landing-benefit-icon"><MessageCircleMore size={26} /></div><h3>Semua percakapan dan tugas tersusun rapi</h3><p>Setiap divisi punya ruangnya sendiri. Instruksi, progres, dan hasil agen tidak tercecer.</p><div className="landing-benefit-preview"><span><span className="landing-avatar avatar-blue"><Bot size={16} /></span> Agen Riset</span><span className="landing-preview-line" /><span className="landing-preview-line short" /><span className="landing-preview-pill"><CheckCircle2 size={13} /> Siap ditinjau</span></div></article>
              <article className="landing-benefit-small"><div className="landing-benefit-icon blue"><GitBranch size={25} /></div><h3>Alur kerja lebih lancar</h3><p>Hubungkan beberapa agen dan teruskan pekerjaan setelah hasil disetujui.</p><div className="landing-step-graphic"><span>Riset</span><ArrowRight size={17} /><span>Tulis</span><ArrowRight size={17} /><span>Tinjau</span></div></article>
              <article className="landing-benefit-small"><div className="landing-benefit-icon peach"><CircleDollarSign size={25} /></div><h3>Anggaran tetap terlihat</h3><p>Lihat penggunaan token dan perkiraan biaya agar setiap divisi bekerja sesuai rencana.</p><div className="landing-cost-graphic"><span>Penggunaan bulan ini</span><strong>Jelas & terukur</strong><div><i /></div></div></article>
            </div>
          </div>
        </section>

        <section className="landing-section landing-features" id="fitur">
          <div className="landing-container">
            <div className="landing-section-heading"><span className="landing-kicker">FITUR UTAMA</span><h2>Semua yang dibutuhkan<br /><span>untuk mengelola agen AI.</span></h2><p>Pilih kemampuan yang sesuai dengan cara tim Anda bekerja.</p></div>
            <div className="landing-feature-grid">{features.map(({ icon: Icon, title, description, tone }) => <article className="landing-feature-card" key={title}><span className={`landing-feature-icon ${tone}`}><Icon size={23} /></span><h3>{title}</h3><p>{description}</p></article>)}</div>
          </div>
        </section>

        <section className="landing-section landing-how" id="cara">
          <div className="landing-container">
            <div className="landing-section-heading"><span className="landing-kicker">CARA KERJA</span><h2>Mulai dalam <span>5 langkah.</span></h2><p>Alurnya sederhana dari menyiapkan agen hingga menyetujui hasil pekerjaan.</p></div>
            <div className="landing-steps">{steps.map(({ number, title, detail, icon: Icon }) => <article className="landing-step" key={number}><span className="landing-step-icon"><Icon size={26} /></span><span className="landing-step-number">LANGKAH {number}</span><h3>{title}</h3><p>{detail}</p></article>)}</div>
            <button className="landing-button landing-button-primary landing-centered-cta" onClick={onOpenApp}>Buka Dashboard <ArrowRight size={18} /></button>
          </div>
        </section>

        <section className="landing-section landing-control">
          <div className="landing-container landing-control-grid"><div className="landing-control-visual"><div className="landing-approval-card"><span className="landing-approval-badge"><CheckCircle2 size={15} /> Perlu persetujuan</span><h3>Draft artikel sudah siap</h3><p>Agen Konten menyelesaikan tugas. Tinjau sebelum diteruskan ke langkah berikutnya.</p><div><span><Check size={15} /> Setujui</span><span>Revisi</span><span>Tolak</span></div></div><div className="landing-control-spark"><ShieldCheck size={32} /></div></div><div className="landing-control-copy"><span className="landing-kicker">TETAP DI TANGAN ANDA</span><h2>AI bekerja.<br /><span>Anda yang memutuskan.</span></h2><p>Hasil agen masuk ke tahap peninjauan. Berikan masukan, minta revisi, atau lanjutkan alur kerja saat hasilnya sudah sesuai.</p><ul><li><CheckCircle2 size={18} /> Lihat progres dan catatan tugas</li><li><CheckCircle2 size={18} /> Setujui atau revisi hasil</li><li><CheckCircle2 size={18} /> Terima notifikasi saat perlu tindakan</li></ul></div></div>
        </section>

        <section className="landing-section landing-faq" id="faq"><div className="landing-container landing-faq-grid"><div className="landing-faq-copy"><span className="landing-kicker">TANYA JAWAB</span><h2>Masih ada yang<br /><span>ingin ditanyakan?</span></h2><p>Beberapa hal yang sering ditanyakan sebelum mulai memakai AI Command Center.</p></div><div className="landing-faq-list">{questions.map(({ question, answer }, index) => <div className="landing-faq-item" key={question}><button type="button" onClick={() => setOpenQuestion((current) => current === index ? null : index)} aria-expanded={openQuestion === index}><span>{question}</span><ChevronDown size={19} className={openQuestion === index ? 'is-open' : ''} /></button>{openQuestion === index && <p>{answer}</p>}</div>)}</div></div></section>

        <section className="landing-final"><div className="landing-container landing-final-inner"><span className="landing-eyebrow"><Sparkles size={15} /> Mulai dari satu tempat</span><h2>Siap mengatur tim AI<br />dengan lebih mudah?</h2><p>Buka dashboard dan mulai susun ruang kerja Anda.</p><button className="landing-button landing-button-white" onClick={onOpenApp}>Buka Dashboard <ArrowRight size={18} /></button></div></section>
      </main>

      <footer className="landing-footer"><div className="landing-container landing-footer-inner"><a className="landing-brand" href="#beranda"><span className="landing-brand-symbol"><Command size={21} /></span><span>AI Command <b>Center</b></span></a><span>Ruang kerja untuk mengelola agen dan tugas AI.</span><button type="button" onClick={onOpenApp}>Masuk ke dashboard <ArrowRight size={16} /></button></div></footer>
    </div>
  );
}

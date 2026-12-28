import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calculator,
  Check,
  ChevronDown,
  CircleCheck,
  FileText,
  Landmark,
  Layers,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';

interface Props {
  onEnter: () => void;
  onCreateAccount?: () => void;
}

const delay = (ms: number) => ({ '--d': `${ms}ms` } as React.CSSProperties);

const MODULOS = [
  '11 simuladores',
  'Contabilidade em partidas dobradas',
  '26 documentos prontos a assinar',
  'SAF-T (PT) 1.04_01',
  'Cofre cifrado no browser',
  'Importação de clientes',
  'Assistente sem nomes',
  'Backup e restauro',
];

const SIMULADORES: [string, string][] = [
  ['Fiscal', 'ENI vs sociedade, lado a lado.'],
  ['IRS', 'Modelo 3: escalões, IRS Jovem, deduções e reembolso.'],
  ['Previsão', 'Modelo 22: Q07, Q09, Q10, derramas e PPC.'],
  ['Viaturas', 'IVA dedutível e tributação autónoma, por categoria.'],
  ['Aquisição', 'Compra, crédito, leasing e renting com o mesmo regime.'],
  ['Salário', 'Líquido do trabalhador e custo para a empresa.'],
  ['SS Independente', 'Contribuições de quem trabalha por conta própria.'],
  ['Tickets', 'Subsídio de alimentação: limite isento e poupança.'],
  ['IMT', 'Imposto municipal e imposto do selo na compra.'],
  ['Imóveis', 'Arrendar à empresa ou entrar com o imóvel em espécie.'],
  ['Diagnóstico', 'Cinco pilares de solidez financeira da empresa.'],
];

const TABS = [
  { id: 'inicio', label: 'Visão geral', icon: Layers },
  { id: 'fiscal', label: 'Simulador fiscal', icon: Calculator },
  { id: 'contab', label: 'Contabilidade', icon: BookOpen },
  { id: 'docs', label: 'Documentos', icon: FileText },
];

const FAQS: [string, string][] = [
  ['Preciso de instalar alguma coisa?', 'Não. Abre no browser, com sessão própria. Os documentos saem em PDF, Word, Excel ou CSV.'],
  ['Os valores substituem o contabilista?', 'Não. São cálculos indicativos, com base legal e pressupostos à vista; a validação final é sempre de um contabilista certificado.'],
  ['Os meus dados ficam separados?', 'Sim. Cada gabinete tem os seus clientes, tarefas, cofre e documentos; trocar de gabinete troca tudo.'],
  ['O cofre guarda as passwords em claro?', 'Não. As credenciais são cifradas no browser com a sua passphrase (PBKDF2 + AES-GCM) antes de saírem do computador.'],
  ['Posso levar o gabinete comigo?', 'Sim. Exporta um ficheiro único com clientes, fichas, obrigações, tarefas, contactos, documentos e cofre, e restaura noutro computador.'],
  ['A IA vê os nomes dos meus clientes?', 'Não. O assistente trabalha sem os nomes dos clientes: só sabe quantos são.'],
  ['O SAF-T é validado antes de sair?', 'Sim. O ficheiro é validado antes de sair, segundo as regras do esquema SAF-T (PT) 1.04_01. Nos testes também é verificado contra o XSD oficial.'],
];

function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.lp [data-reveal]'));
    if (!('IntersectionObserver' in window)) {
      els.forEach((e) => e.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add('is-in');
            io.unobserve(en.target);
          }
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -6% 0px' },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

function ScreenInicio() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-top">
        <h4>Bom dia, Ana.</h4>
        <span className="lp-pill">O gabinete num relance</span>
      </div>
      <div className="lp-kpis">
        <div className="lp-kpi">
          <span>Clientes ativos</span>
          <b>34</b>
          <small>+2 este mês</small>
        </div>
        <div className="lp-kpi">
          <span>Obrigações esta semana</span>
          <b>7</b>
          <small>3 já entregues</small>
        </div>
        <div className="lp-kpi">
          <span>Documentos prontos</span>
          <b>12</b>
          <small>a aguardar envio</small>
        </div>
      </div>
      <div className="lp-mini-grid">
        <div className="lp-panel">
          <h5>Próximos prazos</h5>
          {[
            ['IVA · 2.ª fase', '19 dez'],
            ['Retenções na fonte', '20 dez'],
            ['SAF-T (PT) · contabilidade', 'fev'],
            ['Modelo 22 · Q09 / Q10', '31 mai'],
          ].map(([a, b]) => (
            <div key={a} className="lp-row">
              <span>{a}</span>
              <b>{b}</b>
            </div>
          ))}
        </div>
        <div className="lp-panel">
          <h5>Ritmo do mês</h5>
          <div className="lp-bars">
            {[38, 55, 44, 72, 62, 88, 70, 96, 58, 78, 84, 64].map((h, i) => (
              <i key={i} style={{ height: `${h}%` }} />
            ))}
          </div>
          <div className="lp-row" style={{ borderTop: 0, marginTop: 6 }}>
            <span>Entregas concluídas</span>
            <b>86%</b>
          </div>
        </div>
      </div>
    </div>
  );
}

function ScreenFiscal() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-top">
        <h4>Fiscal · ENI vs sociedade</h4>
        <span className="lp-pill">Exemplo</span>
      </div>
      <p className="lp-screen-note">O mesmo perfil, dois cenários lado a lado — com a base legal e os pressupostos à vista.</p>
      <div className="lp-two">
        <div className="lp-scenario">
          <span className="lp-mono-tag">Cenário A</span>
          <strong>Empresário individual</strong>
          <b className="lp-scenario-value">11 380 €</b>
          <small>custo anual estimado</small>
          <div className="lp-bar">
            <i style={{ width: '72%' }} />
          </div>
        </div>
        <div className="lp-scenario is-win">
          <span className="lp-mono-tag">Cenário B</span>
          <strong>Sociedade por quotas</strong>
          <b className="lp-scenario-value">9 240 €</b>
          <small>custo anual estimado</small>
          <div className="lp-bar">
            <i style={{ width: '56%' }} />
          </div>
        </div>
      </div>
      <div className="lp-panel" style={{ marginTop: 10 }}>
        <h5>Pressupostos</h5>
        <div className="lp-row">
          <span>Rendimento anual considerado</span>
          <b>48 000 €</b>
        </div>
        <div className="lp-row">
          <span>Regime e escalões aplicados</span>
          <b>2026</b>
        </div>
      </div>
    </div>
  );
}

function ScreenContab() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-top">
        <h4>Contabilidade · 2026</h4>
        <span className="lp-pill">SAF-T 1.04_01</span>
      </div>
      <div className="lp-two">
        <div className="lp-panel">
          <h5>Livro de lançamentos</h5>
          {[
            ['02 jan', 'FT 2026/1 · Prestações de serviços', '500,00 €'],
            ['15 jan', 'FT 2026/2 · Compra de materiais', '— 200,00 €'],
            ['28 jan', 'Reversão de lançamento', '— 45,00 €'],
            ['31 jan', 'Apuramento de IVA', 'equilibrado'],
          ].map(([d, t, v]) => (
            <div key={d} className="lp-row lp-row-ledger">
              <span>{d}</span>
              <span className="lp-row-desc">{t}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
        <div className="lp-panel">
          <h5>Balancete &amp; fecho</h5>
          {[
            ['Vendas e serviços', '500,00 €'],
            ['Compras e gastos', '245,00 €'],
            ['IVA liquidado', '104,00 €'],
            ['Fecho do período', '12 / 12'],
          ].map(([a, b]) => (
            <div key={a} className="lp-row">
              <span>{a}</span>
              <b>{b}</b>
            </div>
          ))}
          <div className="lp-chip-row">
            <span className="lp-mini-chip">
              <CircleCheck size={11} /> SAF-T (PT) 1.04_01
            </span>
            <span className="lp-mini-chip">
              <CircleCheck size={11} /> Validador AT
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ScreenDocs() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-top">
        <h4>Documentos · 26 prontos a assinar</h4>
        <span className="lp-pill">Com a marca do escritório</span>
      </div>
      <div className="lp-docs-layout">
        <div className="lp-paper">
          <div className="lp-paper-band" />
          <div className="lp-paper-brand">
            <img src="/logo.svg" alt="" width={18} height={18} />
            <span>O seu gabinete</span>
          </div>
          <div className="lp-paper-title">Proposta de honorários</div>
          <div className="lp-paper-line" style={{ width: '82%' }} />
          <div className="lp-paper-line" style={{ width: '64%' }} />
          <div className="lp-paper-line" style={{ width: '74%' }} />
          <div className="lp-paper-rule" />
          <div className="lp-paper-total">
            <span>Total mensal</span>
            <b>450 €</b>
          </div>
        </div>
        <div className="lp-doc-list">
          <div className="lp-panel">
            <h5>Grupos</h5>
            {[
              ['Demonstrações', 'Balanço, resultados, capital próprio, fluxos'],
              ['Encerramento', 'Ata da assembleia, previsão e responsabilidade'],
              ['Pacote cliente', 'Capa, proposta de honorários e contrato'],
              ['Mapas', 'Controlo mensal e recursos humanos'],
              ['Simuladores', 'Uma folha A4 por simulação'],
            ].map(([a, b]) => (
              <div key={a} className="lp-row">
                <b>{a}</b>
                <span className="lp-doc-sub">{b}</span>
              </div>
            ))}
          </div>
          <div className="lp-chip-row">
            {['PDF', 'Word', 'Excel', 'CSV'].map((f) => (
              <span key={f} className="lp-mini-chip">
                {f}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage({ onEnter, onCreateAccount }: Props) {
  const [scrolled, setScrolled] = useState(false);
  const [tab, setTab] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const artRef = useRef<HTMLDivElement>(null);
  useReveal();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!autoplay) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setInterval(() => setTab((v) => (v + 1) % TABS.length), 5600);
    return () => window.clearInterval(t);
  }, [autoplay]);

  useEffect(() => {
    const el = artRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty('--px', x.toFixed(3));
        el.style.setProperty('--py', y.toFixed(3));
      });
    };
    const onLeave = () => {
      el.style.setProperty('--px', '0');
      el.style.setProperty('--py', '0');
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  const pickTab = (i: number) => {
    setTab(i);
    setAutoplay(false);
  };

  return (
    <div className="lp">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,600;1,9..144,300;1,9..144,600&family=Geist:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');

        .lp {
          --ink:#0A1A2B; --navy:#0B1D2D; --blue:#0677FF; --blue-deep:#0459C4; --cyan:#00C2FF; --ice:#9FE2FF;
          --paper:#F5F9FF; --white:#FFFFFF; --muted:#4B6380; --soft:#EAF3FF;
          --line:rgba(11,29,45,.10); --line-2:rgba(11,29,45,.16);
          background:var(--paper); color:var(--ink); overflow-x:clip;
          font-family:Geist, "Helvetica Neue", sans-serif; font-size:16px; line-height:1.5;
          -webkit-font-smoothing:antialiased; text-rendering:optimizeLegibility;
        }
        .lp * { box-sizing:border-box; }
        .lp ::selection { background:#0677FF; color:#fff; }
        .lp img { max-width:100%; }
        .lp a { color:inherit; }
        .lp [id] { scroll-margin-top: 92px; }
        .lp-wrap { width:100%; max-width:1200px; margin:0 auto; padding:0 28px; }
        .lp-mono { font-family:"JetBrains Mono", monospace; font-size:11px; letter-spacing:.16em; text-transform:uppercase; }
        .lp-eyebrow { display:inline-flex; align-items:center; gap:10px; font-family:"JetBrains Mono", monospace; font-size:11px; letter-spacing:.18em; text-transform:uppercase; color:var(--blue-deep); }
        .lp-eyebrow i { width:22px; height:1px; background:var(--blue); display:inline-block; }
        .lp-serif { font-family:Fraunces, Georgia, serif; }

        .lp-grain { position:fixed; inset:0; z-index:90; pointer-events:none; opacity:.035; mix-blend-mode:multiply;
          background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E"); }

        /* ── Reveal ─────────────────────────────────────────────── */
        .lp [data-reveal] { opacity:0; transform:translateY(22px); transition:opacity .85s cubic-bezier(.2,.7,.2,1), transform .85s cubic-bezier(.2,.7,.2,1); transition-delay:var(--d,0ms); }
        .lp [data-reveal].is-in { opacity:1; transform:none; }
        .lp-in { animation:lpIn .95s cubic-bezier(.2,.7,.2,1) both; }
        .lp-d1{animation-delay:.06s}.lp-d2{animation-delay:.16s}.lp-d3{animation-delay:.26s}.lp-d4{animation-delay:.36s}.lp-d5{animation-delay:.46s}
        @keyframes lpIn { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:none; } }
        @keyframes lpSpin { to { transform:rotate(360deg); } }
        @keyframes lpFloat { 0%,100% { transform:translateY(-6px) rotate(-1.2deg); } 50% { transform:translateY(8px) rotate(1.2deg); } }
        @keyframes lpBreathe { 0%,100% { opacity:.8; transform:scale(1); } 50% { opacity:1; transform:scale(1.06); } }
        @keyframes lpDrift { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-9px); } }
        @keyframes lpTicker { to { transform:translateX(-50%); } }
        @keyframes lpScreen { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }

        /* ── Buttons ────────────────────────────────────────────── */
        .lp-btn { display:inline-flex; align-items:center; justify-content:center; gap:9px; border-radius:999px; padding:13px 21px; font-family:inherit; font-weight:600; font-size:14px; line-height:1; border:1px solid transparent; cursor:pointer; text-decoration:none; transition:transform .3s cubic-bezier(.2,.7,.2,1), box-shadow .3s ease, background .3s ease, color .3s ease, border-color .3s ease; }
        .lp-btn:hover { transform:translateY(-2px); }
        .lp-btn:active { transform:translateY(0); }
        .lp-btn-primary { background:linear-gradient(135deg, #0A86FF 0%, #0677FF 46%, #0459C4 100%); color:#fff; box-shadow:0 18px 38px -18px rgba(6,119,255,.65), inset 0 1px 0 rgba(255,255,255,.25); }
        .lp-btn-primary:hover { box-shadow:0 24px 46px -18px rgba(6,119,255,.8), inset 0 1px 0 rgba(255,255,255,.3); }
        .lp-btn-ghost { background:rgba(255,255,255,.62); border-color:var(--line-2); color:var(--ink); }
        .lp-btn-ghost:hover { background:#fff; border-color:rgba(6,119,255,.45); color:var(--blue-deep); }
        .lp-btn-sm { padding:10px 17px; font-size:13px; }
        .lp-btn-lg { padding:16px 25px; font-size:15px; }
        .lp-btn-inverse { background:#fff; color:var(--navy); }
        .lp-btn-inverse:hover { background:var(--ice); }
        .lp-btn-ghost-inverse { background:rgba(255,255,255,.06); border-color:rgba(255,255,255,.22); color:#EAF3FF; }
        .lp-btn-ghost-inverse:hover { background:rgba(255,255,255,.12); border-color:rgba(159,226,255,.55); color:#fff; }

        /* ── Header ─────────────────────────────────────────────── */
        .lp-header { position:sticky; top:0; z-index:60; border-bottom:1px solid transparent; background:rgba(245,249,255,.72); backdrop-filter:blur(16px) saturate(1.3); -webkit-backdrop-filter:blur(16px) saturate(1.3); transition:background .3s, border-color .3s; }
        .lp-header.is-scrolled { background:rgba(247,250,255,.9); border-color:var(--line); }
        .lp-header-in { display:flex; align-items:center; justify-content:space-between; gap:18px; height:68px; }
        .lp-brand { display:inline-flex; align-items:center; gap:10px; text-decoration:none; font-weight:700; font-size:17px; letter-spacing:-.02em; color:var(--ink); }
        .lp-brand img { width:32px; height:32px; object-fit:contain; }
        .lp-brand b { font-weight:400; color:var(--blue); }
        .lp-nav { display:flex; align-items:center; gap:26px; }
        .lp-nav-links { display:flex; align-items:center; gap:26px; }
        .lp-nav-links a { text-decoration:none; font-size:13.5px; font-weight:500; color:#3C536D; position:relative; padding:4px 0; transition:color .2s; }
        .lp-nav-links a::after { content:''; position:absolute; left:0; right:0; bottom:-2px; height:1.5px; background:var(--blue); transform:scaleX(0); transform-origin:left; transition:transform .3s cubic-bezier(.2,.7,.2,1); }
        .lp-nav-links a:hover { color:var(--ink); }
        .lp-nav-links a:hover::after { transform:scaleX(1); }
        .lp-nav-cta { display:flex; align-items:center; gap:9px; }

        /* ── Hero ───────────────────────────────────────────────── */
        .lp-hero { position:relative; overflow:clip; padding:64px 0 84px; }
        .lp-hero-bg { position:absolute; inset:0; pointer-events:none;
          background:
            radial-gradient(900px 560px at 78% 40%, rgba(0,194,255,.20), transparent 62%),
            radial-gradient(720px 460px at 70% 48%, rgba(6,119,255,.22), transparent 66%),
            radial-gradient(720px 480px at 4% 4%, rgba(159,226,255,.32), transparent 70%),
            linear-gradient(180deg, #F8FBFF 0%, #EEF6FF 62%, #F5F9FF 100%); }
        .lp-hero-bg::before { content:''; position:absolute; inset:0; opacity:.5;
          background-image:radial-gradient(rgba(11,29,45,.16) 1px, transparent 1.2px); background-size:26px 26px;
          -webkit-mask-image:radial-gradient(ellipse at 52% 42%, #000 24%, transparent 78%); mask-image:radial-gradient(ellipse at 52% 42%, #000 24%, transparent 78%); }
        .lp-hero-in { position:relative; display:grid; grid-template-columns:minmax(0,1.04fr) minmax(0,.96fr); gap:34px; align-items:center; }
        .lp-kicker { display:inline-flex; align-items:center; gap:10px; padding:8px 14px; border-radius:999px; border:1px solid rgba(6,119,255,.18); background:rgba(255,255,255,.6); font-family:"JetBrains Mono", monospace; font-size:10.5px; letter-spacing:.15em; text-transform:uppercase; color:#274B72; }
        .lp-kicker i { width:7px; height:7px; border-radius:50%; background:linear-gradient(135deg, #00C2FF, #0677FF); box-shadow:0 0 0 4px rgba(0,194,255,.16); animation:lpBreathe 4s ease-in-out infinite; }
        .lp-h1 { font-family:Fraunces, Georgia, serif; font-weight:300; font-size:clamp(46px, 6.8vw, 92px); line-height:.94; letter-spacing:-.038em; margin:26px 0 0; text-wrap:balance; }
        .lp-h1 em { display:block; font-style:italic; font-weight:300; color:var(--blue); background:linear-gradient(100deg, #0677FF 10%, #00A8EC 70%, #0677FF 100%); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; padding-bottom:.08em; }
        .lp-lede { margin:26px 0 0; max-width:545px; font-size:17px; line-height:1.7; color:var(--muted); }
        .lp-cta-row { display:flex; flex-wrap:wrap; gap:12px; margin-top:32px; }
        .lp-trust { display:flex; flex-wrap:wrap; gap:10px 24px; margin-top:30px; font-size:12.5px; font-weight:500; color:var(--muted); }
        .lp-trust span { display:inline-flex; align-items:center; gap:7px; }
        .lp-trust svg { color:var(--blue); }

        .lp-hero-art { position:relative; display:grid; place-items:center; aspect-ratio:1/1; min-width:0; --px:0; --py:0; }
        .lp-orb-halo { position:absolute; width:84%; aspect-ratio:1; border-radius:50%; filter:blur(20px); animation:lpBreathe 9s ease-in-out infinite;
          background:radial-gradient(circle at 45% 42%, rgba(0,194,255,.52), rgba(6,119,255,.28) 38%, rgba(6,119,255,0) 68%); }
        .lp-orb-logo { position:relative; z-index:3; width:min(76%, 470px); height:auto; animation:lpFloat 8s ease-in-out infinite; filter:drop-shadow(0 36px 64px rgba(6,119,255,.34)); translate:calc(var(--px) * 18px) calc(var(--py) * 14px); transition:translate .3s ease-out; }
        .lp-orbit { position:absolute; left:50%; top:50%; translate:-50% -50%; border-radius:50%; border:1px dashed rgba(6,119,255,.22); pointer-events:none; }
        .lp-orbit-a { width:88%; aspect-ratio:1; animation:lpSpin 54s linear infinite; }
        .lp-orbit-b { width:66%; aspect-ratio:1; border:1px solid rgba(0,194,255,.18); animation:lpSpin 36s linear infinite reverse; }
        .lp-orbit-c { width:106%; aspect-ratio:1; border-color:rgba(11,29,45,.08); animation:lpSpin 84s linear infinite; }
        .lp-sat { position:absolute; top:-5px; left:50%; width:10px; height:10px; margin-left:-5px; border-radius:50%;
          background:radial-gradient(circle at 35% 35%, #fff, #9FE2FF 40%, #0677FF 100%);
          box-shadow:0 0 0 4px rgba(0,194,255,.14), 0 0 22px 5px rgba(0,194,255,.55); }
        .lp-orbit-b .lp-sat { width:7px; height:7px; margin-left:-3.5px; top:-4px; background:radial-gradient(circle at 35% 35%, #fff, #00C2FF 55%, #0677FF 100%); }
        .lp-orbit-c .lp-sat { width:5px; height:5px; margin-left:-2.5px; top:-3px; background:#0677FF; box-shadow:0 0 0 3px rgba(6,119,255,.12); }
        .lp-float { position:absolute; z-index:4; border-radius:16px; border:1px solid rgba(255,255,255,.9); background:rgba(255,255,255,.84);
          backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px); box-shadow:0 24px 54px -24px rgba(8,40,84,.4), 0 0 0 1px rgba(11,29,45,.04); }
        .lp-float-a { top:7%; right:-2%; padding:14px 17px 13px; animation:lpDrift 9s ease-in-out infinite; translate:calc(var(--px) * -24px) calc(var(--py) * -17px); transition:translate .3s ease-out; }
        .lp-float-b { bottom:9%; left:-2%; display:inline-flex; align-items:center; gap:8px; padding:11px 15px; font-size:12px; font-weight:600; color:#173A5E; animation:lpDrift 10s ease-in-out -3.2s infinite; translate:calc(var(--px) * 22px) calc(var(--py) * 16px); transition:translate .3s ease-out; }
        .lp-float-b svg { color:var(--blue); flex:none; }
        .lp-float-k { display:block; font-family:"JetBrains Mono", monospace; font-size:9.5px; letter-spacing:.13em; text-transform:uppercase; color:#5B7490; }
        .lp-float-a b { display:block; margin-top:3px; font-family:Fraunces, Georgia, serif; font-size:27px; font-weight:600; letter-spacing:-.02em; color:var(--ink); line-height:1.1; }
        .lp-float-a small { display:block; margin-top:2px; font-size:10.5px; color:#7087A0; }

        /* ── Ticker ─────────────────────────────────────────────── */
        .lp-ticker { border-top:1px solid var(--line); border-bottom:1px solid var(--line); background:#fff; overflow:hidden; }
        .lp-ticker-track { display:flex; width:max-content; animation:lpTicker 46s linear infinite; }
        .lp-ticker:hover .lp-ticker-track { animation-play-state:paused; }
        .lp-ticker-group { display:flex; }
        .lp-ticker-item { display:inline-flex; align-items:center; gap:16px; padding:15px 26px 15px 0; white-space:nowrap; font-family:"JetBrains Mono", monospace; font-size:10.5px; letter-spacing:.16em; text-transform:uppercase; color:#4B6380; }
        .lp-ticker-item::before { content:''; width:6px; height:6px; border-radius:50%; background:linear-gradient(135deg, #00C2FF, #0677FF); box-shadow:0 0 0 3px rgba(0,194,255,.12); margin-left:26px; }

        /* ── Sections ───────────────────────────────────────────── */
        .lp-section { position:relative; padding:104px 0; }
        .lp-section-head { max-width:760px; }
        .lp-h2 { margin:16px 0 0; font-family:Fraunces, Georgia, serif; font-weight:300; font-size:clamp(34px, 4.6vw, 58px); line-height:1.02; letter-spacing:-.032em; text-wrap:balance; }
        .lp-h2 em { font-style:italic; color:var(--blue); }
        .lp-sub { margin:17px 0 0; max-width:590px; font-size:15.5px; line-height:1.72; color:var(--muted); }
        .lp-section-head-row { display:flex; align-items:flex-end; justify-content:space-between; gap:24px; flex-wrap:wrap; }

        /* ── Bento ──────────────────────────────────────────────── */
        .lp-bento { display:grid; grid-template-columns:repeat(12, minmax(0,1fr)); gap:16px; margin-top:48px; }
        .lp-card { position:relative; overflow:hidden; border-radius:24px; padding:28px; border:1px solid var(--line); background:rgba(255,255,255,.7); transition:transform .55s cubic-bezier(.2,.7,.2,1), border-color .3s ease, box-shadow .55s ease; }
        .lp-card::before { content:''; position:absolute; inset:0; opacity:0; transition:opacity .5s ease; pointer-events:none;
          background:radial-gradient(520px 280px at 88% 0%, rgba(0,194,255,.16), transparent 70%); }
        .lp-card:hover { transform:translateY(-4px); border-color:rgba(6,119,255,.3); box-shadow:0 30px 70px -38px rgba(6,119,255,.45); }
        .lp-card:hover::before { opacity:1; }
        .lp-card-top { display:flex; align-items:center; justify-content:space-between; margin-bottom:22px; }
        .lp-card-ico { width:38px; height:38px; display:grid; place-items:center; border-radius:12px; background:#fff; border:1px solid var(--line); color:var(--blue-deep); box-shadow:0 6px 16px -8px rgba(11,29,45,.18); }
        .lp-card h3 { position:relative; margin:0; font-family:Fraunces, Georgia, serif; font-weight:300; font-size:clamp(24px, 2.4vw, 33px); line-height:1.08; letter-spacing:-.025em; text-wrap:balance; }
        .lp-card p { position:relative; margin:12px 0 0; font-size:14px; line-height:1.68; color:var(--muted); }
        .lp-c7 { grid-column:span 7; } .lp-c5 { grid-column:span 5; } .lp-c4 { grid-column:span 4; } .lp-c12 { grid-column:span 12; }
        .lp-chips { position:relative; display:flex; flex-wrap:wrap; gap:8px; margin-top:22px; }
        .lp-chip { padding:7px 12px; border-radius:999px; background:#fff; border:1px solid var(--line); font-size:12px; font-weight:500; color:#263E58; transition:transform .25s ease, border-color .25s, color .25s; }
        .lp-chip:hover { transform:translateY(-2px); border-color:rgba(6,119,255,.45); color:var(--blue-deep); }
        .lp-ledger { position:relative; margin-top:20px; border-top:1px solid var(--line); }
        .lp-ledger-row { display:flex; justify-content:space-between; gap:12px; padding:10px 0; border-bottom:1px solid var(--line); font-size:12.5px; color:#3D5674; }
        .lp-ledger-row b { font-family:"JetBrains Mono", monospace; font-size:12px; font-weight:500; color:var(--ink); }
        .lp-ledger-row.is-total b { color:var(--blue-deep); }
        .lp-big-number { position:relative; display:flex; align-items:baseline; gap:12px; margin-top:6px; font-family:Fraunces, Georgia, serif; font-weight:300; font-size:clamp(58px, 6vw, 88px); line-height:1; letter-spacing:-.045em; }
        .lp-big-number small { font-family:Geist, sans-serif; font-size:12px; font-weight:600; letter-spacing:.1em; text-transform:uppercase; color:var(--blue-deep); }
        .lp-card.is-dark { color:#EAF3FF; border-color:rgba(255,255,255,.12); background:radial-gradient(130% 130% at 88% 6%, #16436F 0%, #0B1D2D 56%, #071522 100%); }
        .lp-card.is-dark::before { background:radial-gradient(420px 260px at 85% 0%, rgba(0,194,255,.28), transparent 70%); opacity:1; }
        .lp-card.is-dark p { color:#B6CCE3; }
        .lp-card.is-dark .lp-card-ico { background:rgba(255,255,255,.08); border-color:rgba(255,255,255,.16); color:var(--ice); }
        .lp-card.is-dark .lp-mono { color:var(--ice); }
        .lp-lock { position:relative; display:inline-flex; align-items:center; gap:8px; margin-top:20px; padding:7px 12px; border-radius:999px; border:1px solid rgba(159,226,255,.25); background:rgba(159,226,255,.08); color:var(--ice); font-family:"JetBrains Mono", monospace; font-size:10px; letter-spacing:.14em; text-transform:uppercase; }
        .lp-c12-in { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:28px; position:relative; }
        .lp-c12-in h4 { display:flex; align-items:center; gap:9px; margin:0 0 8px; font-size:14px; font-weight:600; }
        .lp-c12-in h4 svg { color:var(--blue); }
        .lp-c12-in p { margin:0; font-size:13.5px; line-height:1.66; color:var(--muted); }

        /* ── Inside / app mockup ────────────────────────────────── */
        .lp-inside { position:relative; overflow:clip; padding:104px 0 100px; color:#EAF3FF;
          background:
            radial-gradient(900px 460px at 84% -4%, rgba(6,119,255,.38), transparent 62%),
            radial-gradient(700px 420px at 6% 108%, rgba(0,194,255,.16), transparent 64%),
            linear-gradient(180deg, #061421 0%, #0B1D2D 58%, #071321 100%); }
        .lp-inside::before { content:''; position:absolute; inset:0; opacity:.55;
          background-image:radial-gradient(rgba(255,255,255,.09) 1px, transparent 1.2px); background-size:28px 28px;
          -webkit-mask-image:radial-gradient(ellipse at 50% 10%, #000 20%, transparent 72%); mask-image:radial-gradient(ellipse at 50% 10%, #000 20%, transparent 72%); pointer-events:none; }
        .lp-inside .lp-wrap { position:relative; }
        .lp-inside .lp-eyebrow { color:var(--ice); }
        .lp-inside .lp-eyebrow i { background:var(--cyan); }
        .lp-inside .lp-h2 { color:#fff; }
        .lp-inside .lp-h2 em { color:var(--ice); }
        .lp-inside .lp-sub { color:#A9C2DC; }
        .lp-tabs { display:flex; flex-wrap:wrap; gap:8px; margin-top:34px; }
        .lp-tab { display:inline-flex; align-items:center; gap:8px; padding:10px 16px; border-radius:999px; border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.04); color:#B5CEE7; font-family:inherit; font-size:13px; font-weight:600; cursor:pointer; transition:all .3s ease; }
        .lp-tab:hover { border-color:rgba(0,194,255,.5); color:#fff; }
        .lp-tab[aria-selected="true"] { border-color:transparent; color:#fff; background:linear-gradient(135deg, #0677FF, #00A6E8); box-shadow:0 16px 36px -16px rgba(0,194,255,.75); }
        .lp-tab svg { flex:none; }

        .lp-app-stage { position:relative; margin-top:30px; }
        .lp-app-stage::before { content:''; position:absolute; inset:6% 8%; border-radius:50%; pointer-events:none;
          background:radial-gradient(closest-side, rgba(0,194,255,.34), rgba(6,119,255,.12) 55%, transparent 76%); filter:blur(46px); }
        .lp-app { position:relative; overflow:hidden; border-radius:20px; background:#fff; color:var(--ink); box-shadow:0 60px 120px -40px rgba(0,0,0,.7), 0 0 0 1px rgba(255,255,255,.14); transform:perspective(1600px) rotateX(1.2deg); }
        .lp-app-bar { display:flex; align-items:center; gap:12px; padding:11px 16px; background:#F7FAFF; border-bottom:1px solid rgba(11,29,45,.08); }
        .lp-app-dots { display:flex; gap:5px; }
        .lp-app-dots i { width:9px; height:9px; border-radius:50%; background:#CFE0F2; display:block; }
        .lp-app-dots i:nth-child(1) { background:#9FE2FF; } .lp-app-dots i:nth-child(2) { background:#67C6FF; } .lp-app-dots i:nth-child(3) { background:#0677FF; }
        .lp-app-url { margin:0 auto; padding:4px 15px; border-radius:999px; background:#fff; border:1px solid rgba(11,29,45,.08); font-family:"JetBrains Mono", monospace; font-size:10px; letter-spacing:.06em; color:#5C7490; white-space:nowrap; }
        .lp-app-badge { display:inline-flex; align-items:center; gap:6px; font-size:11px; font-weight:600; color:var(--blue-deep); white-space:nowrap; }
        .lp-app-body { display:grid; grid-template-columns:188px minmax(0,1fr); min-height:440px; }
        .lp-app-side { display:flex; flex-direction:column; gap:4px; padding:16px 12px; background:linear-gradient(180deg, #F8FBFF, #EDF5FF); border-right:1px solid rgba(11,29,45,.08); }
        .lp-app-brand { display:flex; align-items:center; gap:8px; padding:2px 6px 14px; font-size:13px; font-weight:700; letter-spacing:-.02em; }
        .lp-app-brand img { width:22px; height:22px; }
        .lp-app-brand b { font-weight:400; color:var(--blue); }
        .lp-app-nav { display:flex; align-items:center; gap:9px; padding:8px 10px; border-radius:9px; font-size:12px; font-weight:500; color:#52697F; }
        .lp-app-nav svg { flex:none; opacity:.85; }
        .lp-app-nav.is-active { background:#fff; color:var(--ink); font-weight:600; box-shadow:0 3px 10px -4px rgba(11,29,45,.16); }
        .lp-app-user { display:flex; align-items:center; gap:8px; margin-top:auto; padding:8px 8px 2px; font-size:11px; color:var(--muted); }
        .lp-avatar { display:grid; place-items:center; width:25px; height:25px; border-radius:50%; background:linear-gradient(135deg, #0677FF, #00C2FF); color:#fff; font-size:10px; font-weight:700; flex:none; }
        .lp-app-main { padding:22px 24px; background:#FBFDFF; min-width:0; }
        .lp-screen { animation:lpScreen .5s cubic-bezier(.2,.7,.2,1) both; }
        .lp-screen-top { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; }
        .lp-screen-top h4 { margin:0; font-family:Fraunces, Georgia, serif; font-weight:400; font-size:clamp(19px, 2vw, 24px); letter-spacing:-.02em; }
        .lp-pill { flex:none; padding:4px 10px; border-radius:999px; background:rgba(6,119,255,.08); border:1px solid rgba(6,119,255,.16); font-family:"JetBrains Mono", monospace; font-size:9px; letter-spacing:.1em; text-transform:uppercase; color:var(--blue-deep); white-space:nowrap; }
        .lp-screen-note { margin:-4px 0 12px; font-size:11.5px; color:#657D97; }
        .lp-kpis { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:10px; }
        .lp-kpi { padding:12px 13px; border-radius:12px; background:#fff; border:1px solid rgba(11,29,45,.08); }
        .lp-kpi span { display:block; font-family:"JetBrains Mono", monospace; font-size:8.5px; letter-spacing:.1em; text-transform:uppercase; color:#7087A0; }
        .lp-kpi b { display:block; margin-top:6px; font-family:Fraunces, Georgia, serif; font-size:27px; font-weight:600; line-height:1; letter-spacing:-.02em; }
        .lp-kpi small { display:block; margin-top:5px; font-size:10px; color:#7D93AA; }
        .lp-mini-grid { display:grid; grid-template-columns:1.12fr .88fr; gap:10px; margin-top:10px; }
        .lp-two { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
        .lp-panel { padding:12px 14px; border-radius:12px; background:#fff; border:1px solid rgba(11,29,45,.08); min-width:0; }
        .lp-panel h5 { margin:0 0 8px; font-family:"JetBrains Mono", monospace; font-size:8.5px; font-weight:500; letter-spacing:.12em; text-transform:uppercase; color:#7087A0; }
        .lp-row { display:flex; align-items:baseline; justify-content:space-between; gap:10px; padding:7px 0; border-top:1px solid rgba(11,29,45,.06); font-size:11.5px; color:#3C536D; }
        .lp-row:first-of-type { border-top:0; }
        .lp-row b { font-weight:600; color:var(--ink); white-space:nowrap; font-size:11px; }
        .lp-row-ledger { display:grid; grid-template-columns:44px minmax(0,1fr) auto; align-items:baseline; gap:8px; }
        .lp-row-desc { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .lp-bars { display:flex; align-items:flex-end; gap:5px; height:76px; padding-top:8px; }
        .lp-bars i { flex:1; min-width:4px; border-radius:4px 4px 2px 2px; background:linear-gradient(180deg, #33CFFF, #0677FF); opacity:.86; }
        .lp-scenario { display:flex; flex-direction:column; padding:14px 15px; border-radius:12px; background:#fff; border:1px solid rgba(11,29,45,.08); }
        .lp-scenario.is-win { border-color:rgba(6,119,255,.45); box-shadow:0 14px 30px -20px rgba(6,119,255,.7); }
        .lp-mono-tag { font-family:"JetBrains Mono", monospace; font-size:8.5px; letter-spacing:.12em; text-transform:uppercase; color:#7087A0; }
        .lp-scenario strong { margin-top:4px; font-size:12.5px; font-weight:600; color:#2B435D; }
        .lp-scenario-value { margin-top:10px; font-family:Fraunces, Georgia, serif; font-size:29px; font-weight:600; letter-spacing:-.02em; line-height:1; }
        .lp-scenario small { margin-top:3px; font-size:10px; color:#7D93AA; }
        .lp-bar { height:6px; margin-top:13px; border-radius:99px; background:#E7F0FB; overflow:hidden; }
        .lp-bar i { display:block; height:100%; border-radius:99px; background:linear-gradient(90deg, #0677FF, #00C2FF); }
        .lp-chip-row { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
        .lp-mini-chip { display:inline-flex; align-items:center; gap:5px; padding:4px 8px; border-radius:999px; border:1px solid rgba(6,119,255,.16); background:rgba(6,119,255,.06); font-size:9.5px; font-weight:600; color:var(--blue-deep); }
        .lp-docs-layout { display:grid; grid-template-columns:.72fr 1fr; gap:16px; align-items:start; }
        .lp-paper { position:relative; padding:16px 15px 14px; border-radius:6px; background:#fff; border:1px solid rgba(11,29,45,.08); box-shadow:12px 16px 0 -6px #E3EFFD, 0 18px 40px -24px rgba(11,29,45,.35); transform:rotate(-1.4deg); overflow:hidden; }
        .lp-paper-band { position:absolute; top:0; left:0; right:0; height:5px; background:linear-gradient(90deg, #0677FF, #00C2FF); }
        .lp-paper-brand { display:flex; align-items:center; gap:6px; font-size:9.5px; font-weight:600; color:#35506C; margin-top:4px; }
        .lp-paper-brand img { width:16px; height:16px; }
        .lp-paper-title { margin-top:14px; font-family:Fraunces, Georgia, serif; font-size:19px; line-height:1.05; letter-spacing:-.02em; }
        .lp-paper-line { height:5px; margin-top:8px; border-radius:3px; background:#E5EEF9; }
        .lp-paper-rule { height:1px; margin:14px 0 9px; background:rgba(11,29,45,.12); }
        .lp-paper-total { display:flex; justify-content:space-between; align-items:baseline; font-size:9.5px; color:#657D97; }
        .lp-paper-total b { font-family:Fraunces, Georgia, serif; font-size:18px; color:var(--ink); }
        .lp-doc-list { min-width:0; }
        .lp-doc-sub { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:10.5px; color:#7087A0; }
        .lp-app-caption { margin:16px 0 0; text-align:center; font-family:"JetBrains Mono", monospace; font-size:10px; letter-spacing:.14em; text-transform:uppercase; color:#7F9BB8; }

        /* ── Simuladores ────────────────────────────────────────── */
        .lp-sims { display:grid; grid-template-columns:1fr 1fr; gap:0 56px; margin-top:40px; }
        .lp-sim { display:grid; grid-template-columns:52px minmax(0,1fr) auto; align-items:baseline; gap:14px; padding:21px 0; border-top:1px solid var(--line); transition:padding .35s ease; }
        .lp-sim:last-child { border-bottom:1px solid var(--line); }
        .lp-sim:hover { padding-left:8px; }
        .lp-sim-num { font-family:"JetBrains Mono", monospace; font-size:11px; letter-spacing:.1em; color:var(--blue-deep); }
        .lp-sim h3 { margin:0; font-size:16px; font-weight:600; letter-spacing:-.01em; }
        .lp-sim p { margin:5px 0 0; font-size:13.5px; line-height:1.6; color:var(--muted); }
        .lp-sim-arrow { color:var(--blue); opacity:.35; transition:opacity .3s, transform .3s; }
        .lp-sim:hover .lp-sim-arrow { opacity:1; transform:translate(2px, -2px); }

        /* ── Steps ──────────────────────────────────────────────── */
        .lp-steps { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:32px; margin-top:44px; }
        .lp-step { padding-top:20px; border-top:1px solid var(--line-2); }
        .lp-step-num { font-family:"JetBrains Mono", monospace; font-size:11px; letter-spacing:.14em; color:var(--blue-deep); }
        .lp-step h3 { margin:14px 0 0; font-family:Fraunces, Georgia, serif; font-weight:300; font-size:1.7rem; letter-spacing:-.02em; }
        .lp-step p { margin:9px 0 0; font-size:14px; line-height:1.7; color:var(--muted); }

        /* ── Stats band ─────────────────────────────────────────── */
        .lp-stats { position:relative; overflow:clip; color:#fff; padding:88px 0;
          background:linear-gradient(120deg, #0349B3 0%, #0677FF 48%, #00A6E8 100%); }
        .lp-stats::before { content:''; position:absolute; inset:0; opacity:.5;
          background-image:radial-gradient(rgba(255,255,255,.28) 1px, transparent 1.2px); background-size:30px 30px;
          -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,.7), transparent 90%); mask-image:linear-gradient(180deg, rgba(0,0,0,.7), transparent 90%); }
        .lp-stats::after { content:''; position:absolute; width:520px; height:520px; right:-140px; top:-220px; border-radius:50%; border:1px dashed rgba(255,255,255,.24); pointer-events:none; }
        .lp-stats-grid { position:relative; display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:28px; }
        .lp-stat { border-top:1px solid rgba(255,255,255,.35); padding-top:18px; }
        .lp-stat b { display:block; font-family:Fraunces, Georgia, serif; font-weight:300; font-size:clamp(44px, 5vw, 68px); line-height:.95; letter-spacing:-.035em; }
        .lp-stat span { display:block; margin-top:12px; font-family:"JetBrains Mono", monospace; font-size:10px; letter-spacing:.16em; text-transform:uppercase; color:#CDE7FF; }
        .lp-stat small { display:block; margin-top:6px; font-size:13px; line-height:1.55; color:#E7F3FF; }

        /* ── FAQ ────────────────────────────────────────────────── */
        .lp-faqs { margin-top:36px; border-top:1px solid var(--line); }
        .lp-faq { border-bottom:1px solid var(--line); }
        .lp-faq button { display:flex; align-items:center; justify-content:space-between; gap:18px; width:100%; padding:21px 0; background:none; border:0; text-align:left; font-family:inherit; font-size:16px; font-weight:600; color:var(--ink); cursor:pointer; }
        .lp-faq button svg { flex:none; color:var(--blue); transition:transform .35s cubic-bezier(.2,.7,.2,1); }
        .lp-faq.is-open button svg { transform:rotate(180deg); }
        .lp-faq-body { display:grid; grid-template-rows:0fr; transition:grid-template-rows .4s cubic-bezier(.2,.7,.2,1); }
        .lp-faq.is-open .lp-faq-body { grid-template-rows:1fr; }
        .lp-faq-body > div { overflow:hidden; }
        .lp-faq-body p { margin:0 0 22px; max-width:720px; font-size:14.5px; line-height:1.75; color:var(--muted); }

        /* ── CTA final ──────────────────────────────────────────── */
        .lp-cta { position:relative; overflow:clip; padding:104px 0; color:#EAF3FF;
          background:radial-gradient(820px 460px at 86% 46%, rgba(6,119,255,.45), transparent 64%), linear-gradient(180deg, #071826 0%, #0B1D2D 100%); }
        .lp-cta-orb { position:absolute; right:-90px; top:50%; width:460px; height:460px; translate:0 -50%; opacity:.6; filter:drop-shadow(0 0 60px rgba(0,194,255,.45)); pointer-events:none; }
        .lp-cta-in { position:relative; max-width:680px; }
        .lp-cta .lp-h2 { font-size:clamp(36px, 5.4vw, 64px); color:#fff; }
        .lp-cta .lp-h2 em { color:var(--ice); }
        .lp-cta p { margin:20px 0 0; max-width:520px; font-size:16px; line-height:1.7; color:#A9C2DC; }
        .lp-cta-row { display:flex; flex-wrap:wrap; gap:12px; margin-top:32px; }

        /* ── Footer ─────────────────────────────────────────────── */
        .lp-footer { border-top:1px solid var(--line); background:#fff; }
        .lp-footer-in { display:flex; align-items:center; justify-content:space-between; gap:18px; flex-wrap:wrap; padding:26px 0; font-size:12px; color:#5A718C; }
        .lp-footer-brand { display:inline-flex; align-items:center; gap:9px; font-weight:600; color:var(--ink); }
        .lp-footer-brand img { width:20px; height:20px; }
        .lp-footer-links { display:flex; align-items:center; gap:20px; flex-wrap:wrap; }
        .lp-footer-links a, .lp-footer-links button { background:none; border:0; padding:0; font:inherit; color:#3C536D; text-decoration:none; cursor:pointer; }
        .lp-footer-links a:hover, .lp-footer-links button:hover { color:var(--blue); }
        .lp-footer-note { width:100%; padding-top:16px; border-top:1px solid var(--line); font-size:11px; color:#7A8FA6; }

        /* ── Responsive ─────────────────────────────────────────── */
        @media (max-width:1020px) {
          .lp-hero-in { grid-template-columns:1fr; gap:10px; }
          .lp-hero { padding-top:44px; }
          .lp-hero-art { max-width:520px; margin:14px auto 0; width:100%; }
          .lp-float-a { right:0; } .lp-float-b { left:0; }
          .lp-c7, .lp-c5 { grid-column:span 6; }
          .lp-c4 { grid-column:span 6; }
          .lp-c12-in { grid-template-columns:1fr; gap:22px; }
          .lp-sims { grid-template-columns:1fr; gap:0; }
          .lp-stats-grid { grid-template-columns:repeat(2, minmax(0,1fr)); }
          .lp-cta-orb { right:-200px; opacity:.4; }
        }
        @media (max-width:820px) {
          .lp-nav-links { display:none; }
          .lp-section { padding:78px 0; }
          .lp-inside, .lp-cta { padding:78px 0; }
          .lp-wrap { padding:0 20px; }
          .lp-app-body { grid-template-columns:1fr; }
          .lp-app-side { display:none; }
          .lp-app-main { padding:18px 16px; }
          .lp-bento { gap:12px; }
          .lp-c7, .lp-c5, .lp-c4 { grid-column:span 12; }
          .lp-steps { grid-template-columns:1fr; gap:26px; }
          .lp-sim { grid-template-columns:40px minmax(0,1fr) auto; }
          .lp-docs-layout { grid-template-columns:.8fr 1fr; }
        }
        @media (max-width:620px) {
          .lp-kpis { grid-template-columns:repeat(2, minmax(0,1fr)); }
          .lp-kpis .lp-kpi:last-child { grid-column:span 2; }
          .lp-mini-grid, .lp-two { grid-template-columns:1fr; }
          .lp-docs-layout { grid-template-columns:1fr; }
          .lp-paper { max-width:260px; }
          .lp-hero-art { max-width:390px; }
          .lp-float-a { padding:11px 13px; top:2%; } .lp-float-a b { font-size:22px; }
          .lp-float-b { font-size:11px; padding:9px 12px; bottom:4%; }
          .lp-brand span { display:inline; }
          .lp-stats-grid { gap:22px 18px; }
          .lp-app-url { display:none; }
          .lp-app-badge { margin-left:auto; }
          .lp-btn { padding:12px 17px; font-size:13.5px; }
          .lp-btn-lg { padding:14px 19px; font-size:14px; }
          .lp-cta-orb { display:none; }
          .lp-nav { gap:8px; }
          .lp-tab { padding:9px 12px; font-size:12px; }
          .lp-stats-grid { grid-template-columns:1fr 1fr; }
        }
        @media (prefers-reduced-motion: reduce) {
          .lp-in, .lp-orb-halo, .lp-orb-logo, .lp-orbit, .lp-float, .lp-ticker-track, .lp-kicker i, .lp-screen { animation:none !important; }
          .lp [data-reveal] { opacity:1 !important; transform:none !important; transition:none !important; }
          .lp-btn:hover, .lp-card:hover, .lp-sim:hover { transform:none; }
        }
      `}</style>

      <div className="lp-grain" aria-hidden="true" />

      {/* ── Header ─────────────────────────────────────────────── */}
      <header className={`lp-header${scrolled ? ' is-scrolled' : ''}`}>
        <div className="lp-wrap lp-header-in">
          <a href="/" className="lp-brand" aria-label="Estudo 360 — início">
            <img src="/logo.svg" alt="" width={32} height={32} draggable={false} />
            <span>estudo<b>360</b></span>
          </a>
          <nav className="lp-nav" aria-label="Navegação principal">
            <div className="lp-nav-links">
              <a href="#sistema">Sistema</a>
              <a href="#por-dentro">Por dentro</a>
              <a href="#simuladores">Simuladores</a>
              <a href="#perguntas">Perguntas</a>
            </div>
            <div className="lp-nav-cta">
              <button type="button" onClick={onEnter} className="lp-btn lp-btn-ghost lp-btn-sm">
                Entrar
              </button>
              {onCreateAccount && (
                <button type="button" onClick={onCreateAccount} className="lp-btn lp-btn-primary lp-btn-sm">
                  Criar conta
                </button>
              )}
            </div>
          </nav>
        </div>
      </header>

      {/* ── Hero ───────────────────────────────────────────────── */}
      <section className="lp-hero">
        <div className="lp-hero-bg" aria-hidden="true" />
        <div className="lp-wrap lp-hero-in">
          <div className="lp-hero-copy">
            <div className="lp-kicker lp-in lp-d1">
              <i aria-hidden="true" />
              Plataforma de decisão contabilística · Portugal
            </div>
            <h1 className="lp-h1 lp-in lp-d2">
              O escritório todo,
              <em>em órbita.</em>
            </h1>
            <p className="lp-lede lp-in lp-d3">
              Simuladores fiscais, contabilidade em partidas dobradas, 26 documentos prontos a assinar e um
              cofre cifrado. Para gabinetes que decidem com números — não com pressa.
            </p>
            <div className="lp-cta-row lp-in lp-d4">
              <button type="button" onClick={onEnter} className="lp-btn lp-btn-primary lp-btn-lg">
                Entrar na plataforma
                <ArrowRight size={17} aria-hidden="true" />
              </button>
              <a href="#por-dentro" className="lp-btn lp-btn-ghost lp-btn-lg">
                Ver por dentro
                <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            </div>
            <div className="lp-trust lp-in lp-d5">
              <span>
                <Check size={14} aria-hidden="true" /> Sem instalação
              </span>
              <span>
                <ShieldCheck size={14} aria-hidden="true" /> Dados por gabinete
              </span>
              <span>
                <FileText size={14} aria-hidden="true" /> PDF · Word · Excel · CSV
              </span>
            </div>
          </div>

          <div className="lp-hero-art" ref={artRef} aria-hidden="true">
            <div className="lp-orb-halo" />
            <div className="lp-orbit lp-orbit-c">
              <i className="lp-sat" />
            </div>
            <div className="lp-orbit lp-orbit-b">
              <i className="lp-sat" />
            </div>
            <div className="lp-orbit lp-orbit-a">
              <i className="lp-sat" />
            </div>
            <img className="lp-orb-logo" src="/logo.svg" alt="" width={480} height={480} draggable={false} />
            <div className="lp-float lp-float-a">
              <span className="lp-float-k">Previsão · Modelo 22</span>
              <b>7 386 €</b>
              <small>IRC liquidado (Q10) · exemplo</small>
            </div>
            <div className="lp-float lp-float-b">
              <CircleCheck size={15} />
              <span>SAF-T (PT) 1.04_01 · validado antes de exportar</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Ticker ─────────────────────────────────────────────── */}
      <div className="lp-ticker" aria-hidden="true">
        <div className="lp-ticker-track">
          {[0, 1].map((g) => (
            <div className="lp-ticker-group" key={g}>
              {MODULOS.map((m) => (
                <span className="lp-ticker-item" key={`${g}-${m}`}>
                  {m}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* ── Sistema ────────────────────────────────────────────── */}
      <section id="sistema" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-section-head-row" data-reveal>
            <div className="lp-section-head">
              <div className="lp-eyebrow">
                <i aria-hidden="true" /> O sistema
              </div>
              <h2 className="lp-h2">
                Tudo o que o gabinete precisa,
                <br />
                <em>no mesmo lugar.</em>
              </h2>
              <p className="lp-sub">
                Sem saltar entre folhas de cálculo e ficheiros perdidos. O cliente, as contas, os documentos e o
                cofre vivem no mesmo sítio — e cada gabinete só vê o que é seu.
              </p>
            </div>
          </div>

          <div className="lp-bento">
            <article className="lp-card lp-c7" data-reveal>
              <div className="lp-card-top">
                <span className="lp-mono" style={{ color: 'var(--blue-deep)' }}>
                  01 — Simuladores
                </span>
                <span className="lp-card-ico">
                  <Calculator size={18} aria-hidden="true" />
                </span>
              </div>
              <h3>Onze contas que costumam dar discussão.</h3>
              <p>
                Cada simulação parte do perfil real do cliente e devolve valores, base legal e pressupostos — com o
                enquadramento escolhido, não com médias.
              </p>
              <div className="lp-chips">
                {SIMULADORES.map(([nome]) => (
                  <span className="lp-chip" key={nome}>
                    {nome}
                  </span>
                ))}
              </div>
            </article>

            <article className="lp-card lp-c5" data-reveal style={delay(90)}>
              <div className="lp-card-top">
                <span className="lp-mono" style={{ color: 'var(--blue-deep)' }}>
                  02 — Contabilidade
                </span>
                <span className="lp-card-ico">
                  <BookOpen size={18} aria-hidden="true" />
                </span>
              </div>
              <h3>Partidas dobradas, a sério.</h3>
              <p>Lançamentos validados e imutáveis, reversão com rasto de auditoria, fechos e balancete.</p>
              <div className="lp-ledger" aria-hidden="true">
                {[
                  ['Venda de serviços', '+ 500,00 €'],
                  ['Compra de materiais', '− 200,00 €'],
                  ['Reversão', '− 45,00 €'],
                ].map(([a, b]) => (
                  <div className="lp-ledger-row" key={a}>
                    <span>{a}</span>
                    <b>{b}</b>
                  </div>
                ))}
                <div className="lp-ledger-row is-total">
                  <span>SAF-T (PT) 1.04_01</span>
                  <b>exportação validada</b>
                </div>
              </div>
            </article>

            <article className="lp-card lp-c4" data-reveal>
              <div className="lp-card-top">
                <span className="lp-mono" style={{ color: 'var(--blue-deep)' }}>
                  03 — Documentos
                </span>
                <span className="lp-card-ico">
                  <FileText size={18} aria-hidden="true" />
                </span>
              </div>
              <div className="lp-big-number">
                26 <small>prontos a assinar</small>
              </div>
              <p>
                Proposta, contrato, demonstrações, atas e mapas — uma folha A4 por documento, com a marca do
                escritório. Em PDF, Word, Excel ou CSV.
              </p>
            </article>

            <article className="lp-card lp-c4" data-reveal style={delay(80)}>
              <div className="lp-card-top">
                <span className="lp-mono" style={{ color: 'var(--blue-deep)' }}>
                  04 — Gabinete
                </span>
                <span className="lp-card-ico">
                  <Users size={18} aria-hidden="true" />
                </span>
              </div>
              <h3>Por cliente. Por pessoa.</h3>
              <p>
                Clientes, obrigações e prazos, tarefas, contactos, equipa com cargos e permissões — e uma lixeira
                que recupera o que se apagou.
              </p>
            </article>

            <article className="lp-card is-dark lp-c4" data-reveal style={delay(160)}>
              <div className="lp-card-top">
                <span className="lp-mono">05 — Cofre</span>
                <span className="lp-card-ico">
                  <LockKeyhole size={18} aria-hidden="true" />
                </span>
              </div>
              <h3>Só tu abres.</h3>
              <p>
                As credenciais são cifradas no browser com a tua passphrase — PBKDF2 + AES-GCM — antes de saírem
                do computador. Nem o servidor as vê.
              </p>
              <span className="lp-lock">
                <LockKeyhole size={12} aria-hidden="true" /> cifra no cliente
              </span>
            </article>

            <article className="lp-card lp-c12" data-reveal>
              <div className="lp-c12-in">
                <div>
                  <h4>
                    <Upload size={16} aria-hidden="true" /> Importar
                  </h4>
                  <p>
                    SAF-T, TOConline, Moloni, InvoiceXpress e Vendus — ou CSV/Excel de Primavera, Sage e PHC. Sem
                    duplicar NIF.
                  </p>
                </div>
                <div>
                  <h4>
                    <Sparkles size={16} aria-hidden="true" /> Assistente
                  </h4>
                  <p>Responde em segundos e sem os nomes dos clientes: só sabe quantos são.</p>
                </div>
                <div>
                  <h4>
                    <Landmark size={16} aria-hidden="true" /> Levar contigo
                  </h4>
                  <p>Exporta e restaura o gabinete inteiro num ficheiro — neste ou noutro computador.</p>
                </div>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* ── Por dentro ─────────────────────────────────────────── */}
      <section id="por-dentro" className="lp-inside">
        <div className="lp-wrap">
          <div className="lp-section-head" data-reveal>
            <div className="lp-eyebrow">
              <i aria-hidden="true" /> Por dentro
            </div>
            <h2 className="lp-h2">
              Uma espreitadela ao que está lá dentro.
            </h2>
            <p className="lp-sub">
              Quatro vistas da aplicação: o resumo do gabinete, a comparação fiscal, o livro de contabilidade e os
              documentos. Clica para espreitar.
            </p>
          </div>

          <div className="lp-tabs" role="tablist" aria-label="Vistas da aplicação">
            {TABS.map((t, i) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`lp-tab-${t.id}`}
                  aria-selected={tab === i}
                  aria-controls="lp-tabpanel"
                  className="lp-tab"
                  onClick={() => pickTab(i)}
                >
                  <Icon size={15} aria-hidden="true" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div
            className="lp-app-stage"
            id="lp-tabpanel"
            role="tabpanel"
            aria-labelledby={`lp-tab-${TABS[tab].id}`}
            data-reveal
          >
            <div className="lp-app">
              <div className="lp-app-bar" aria-hidden="true">
                <span className="lp-app-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="lp-app-url">estudo360.pt / gabinete</span>
                <span className="lp-app-badge">
                  <LockKeyhole size={11} /> sessão privada
                </span>
              </div>
              <div className="lp-app-body" aria-hidden="true">
                <aside className="lp-app-side">
                  <div className="lp-app-brand">
                    <img src="/logo.svg" alt="" width={22} height={22} />
                    <span>
                      estudo<b>360</b>
                    </span>
                  </div>
                  {[
                    { label: 'Visão geral', icon: Layers, active: tab === 0 },
                    { label: 'Simuladores', icon: Calculator, active: tab === 1 },
                    { label: 'Contabilidade', icon: BookOpen, active: tab === 2 },
                    { label: 'Documentos', icon: FileText, active: tab === 3 },
                    { label: 'Cofre', icon: LockKeyhole, active: false },
                    { label: 'Equipa', icon: Users, active: false },
                  ].map((it) => {
                    const Icon = it.icon;
                    return (
                      <div key={it.label} className={`lp-app-nav${it.active ? ' is-active' : ''}`}>
                        <Icon size={14} />
                        {it.label}
                      </div>
                    );
                  })}
                  <div className="lp-app-user">
                    <span className="lp-avatar">A</span>
                    <span>
                      <strong style={{ display: 'block', color: 'var(--ink)', fontSize: 11 }}>Ana Ribeiro</strong>
                      Gabinete
                    </span>
                  </div>
                </aside>
                <div className="lp-app-main">
                  {tab === 0 && <ScreenInicio />}
                  {tab === 1 && <ScreenFiscal />}
                  {tab === 2 && <ScreenContab />}
                  {tab === 3 && <ScreenDocs />}
                </div>
              </div>
            </div>
            <p className="lp-app-caption">Ilustração da aplicação · dados de exemplo</p>
          </div>
        </div>
      </section>

      {/* ── Simuladores ────────────────────────────────────────── */}
      <section id="simuladores" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-section-head-row" data-reveal>
            <div className="lp-section-head">
              <div className="lp-eyebrow">
                <i aria-hidden="true" /> Simuladores
              </div>
              <h2 className="lp-h2">
                Contas para decidir,
                <br />
                <em>com base legal à vista.</em>
              </h2>
            </div>
          </div>
          <div className="lp-sims">
            {SIMULADORES.map(([nome, desc], i) => (
              <div className="lp-sim" key={nome} data-reveal style={delay((i % 2) * 70)}>
                <span className="lp-sim-num">{String(i + 1).padStart(2, '0')}</span>
                <div>
                  <h3>{nome}</h3>
                  <p>{desc}</p>
                </div>
                <ArrowUpRight size={17} className="lp-sim-arrow" aria-hidden="true" />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Passos ─────────────────────────────────────────────── */}
      <section className="lp-section" style={{ paddingTop: 0 }}>
        <div className="lp-wrap">
          <div className="lp-section-head" data-reveal>
            <div className="lp-eyebrow">
              <i aria-hidden="true" /> Do ficheiro ao cliente
            </div>
            <h2 className="lp-h2">
              Três passos.
              <br />
              <em>Sem folhas de cálculo pelo meio.</em>
            </h2>
          </div>
          <div className="lp-steps">
            {[
              ['01', 'Importar', 'Ligue TOConline, Moloni, InvoiceXpress ou Vendus, importe um SAF-T ou um CSV/Excel. NIFs duplicados ficam de fora.'],
              ['02', 'Decidir', 'Abra um simulador: cada conta mostra a base legal, os pressupostos e o resultado — pronto a discutir com o cliente.'],
              ['03', 'Entregar', 'Exporte a folha A4, o mapa ou o pacote do cliente em PDF, Word, Excel ou CSV, com a marca do escritório.'],
            ].map(([n, t, d], i) => (
              <div className="lp-step" key={n} data-reveal style={delay(i * 90)}>
                <div className="lp-step-num">{n}</div>
                <h3>{t}</h3>
                <p>{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Stats ──────────────────────────────────────────────── */}
      <section className="lp-stats" aria-label="Números da plataforma">
        <div className="lp-wrap lp-stats-grid">
          {[
            ['26', 'documentos', 'prontos a assinar, com a marca do escritório'],
            ['11', 'simuladores', 'fiscais e de gestão, com base legal'],
            ['1', 'folha A4', 'por documento — sem meias páginas'],
            ['1.04_01', 'SAF-T (PT)', 'validado antes de exportar, segundo o esquema'],
          ].map(([n, l, s], i) => (
            <div className="lp-stat" key={l} data-reveal style={delay(i * 80)}>
              <b>{n}</b>
              <span>{l}</span>
              <small>{s}</small>
            </div>
          ))}
        </div>
      </section>

      {/* ── Perguntas ──────────────────────────────────────────── */}
      <section id="perguntas" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-section-head" data-reveal>
            <div className="lp-eyebrow">
              <i aria-hidden="true" /> Perguntas
            </div>
            <h2 className="lp-h2">
              O que costumam
              <br />
              <em>perguntar.</em>
            </h2>
          </div>
          <div className="lp-faqs" data-reveal>
            {FAQS.map(([q, a], i) => {
              const open = openFaq === i;
              return (
                <div className={`lp-faq${open ? ' is-open' : ''}`} key={q}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenFaq(open ? null : i)}
                  >
                    {q}
                    <ChevronDown size={18} aria-hidden="true" />
                  </button>
                  <div className="lp-faq-body" aria-hidden={!open}>
                    <div>
                      <p>{a}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── CTA final ──────────────────────────────────────────── */}
      <section className="lp-cta">
        <img className="lp-cta-orb" src="/logo.svg" alt="" width={460} height={460} draggable={false} aria-hidden="true" />
        <div className="lp-wrap">
          <div className="lp-cta-in" data-reveal>
            <div className="lp-eyebrow" style={{ color: 'var(--ice)' }}>
              <i aria-hidden="true" style={{ background: 'var(--cyan)' }} /> Próximo passo
            </div>
            <h2 className="lp-h2">
              Pronto para pôr o escritório <em>em órbita?</em>
            </h2>
            <p>
              Crie o gabinete, importe o primeiro cliente e exporte o primeiro documento. Sem instalação, sem
              cartão.
            </p>
            <div className="lp-cta-row">
              <button type="button" onClick={onEnter} className="lp-btn lp-btn-inverse lp-btn-lg">
                Entrar na plataforma
                <ArrowRight size={17} aria-hidden="true" />
              </button>
              {onCreateAccount && (
                <button type="button" onClick={onCreateAccount} className="lp-btn lp-btn-ghost-inverse lp-btn-lg">
                  Criar conta
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-in">
          <span className="lp-footer-brand">
            <img src="/logo.svg" alt="" width={20} height={20} draggable={false} />
            Estudo 360
          </span>
          <div className="lp-footer-links">
            <a href="#sistema">Sistema</a>
            <a href="#por-dentro">Por dentro</a>
            <a href="#simuladores">Simuladores</a>
            <button type="button" onClick={onEnter}>
              Entrar
            </button>
          </div>
          <span className="lp-footer-note">Estudo 360 · plataforma de apoio à decisão · Cálculos indicativos — confirme com o contabilista.</span>
        </div>
      </footer>
    </div>
  );
}

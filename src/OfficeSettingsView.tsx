import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Building2, Image as ImageIcon, Upload, Trash2, Save, Calculator, Plus, X, Info, Download, DatabaseBackup, ShieldCheck, AlertTriangle, Loader2 } from 'lucide-react';
import type { OfficeSettings, EntidadeOutorgante } from './lib/officeSettings';
import { officeSettingsAreComplete } from './lib/officeSettings';
import type { HonorariosConfig, TipoEntidadeCliente } from './lib/honorarios';
import { criarBackupGabinete, descarregarBackup, validarBackup, restaurarBackupGabinete, resumoBackup } from './lib/backupGabinete';
import { loadOfficeSettings } from './lib/officeSettings';
import { downloadHonorariosExcel } from './lib/honorariosExcel';
import { toast } from './lib/toast';
import { can, estadoAcesso } from './lib/permissions';
import type { GabineteRole } from './lib/gabinetes';

interface Props {
  office: OfficeSettings;
  onOfficeChange: (s: OfficeSettings) => void;
  honorarios: HonorariosConfig;
  onHonorariosChange: (c: HonorariosConfig) => void;
  role?: GabineteRole | null;
  /** Cargo ainda a carregar: mostra "a verificar", não "sem permissão". */
  aCarregar?: boolean;
}

type Tab = 'escritorio' | 'honorarios' | 'backup';

const inputCls = "w-full px-3 py-2 bg-[#F5F7FA] border-2 border-[#E2E8F0] rounded-[8px] text-[14px] font-[600] text-[#0F172A] focus:border-[var(--accent)] outline-none transition-all";
const labelCls = "block text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-1.5";
const sectionTitleCls = "text-[13px] font-[800] uppercase tracking-[1px] text-[#0F172A] mb-3";
const eur = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(v || 0);

const TIPO_LABELS: Record<TipoEntidadeCliente, string> = {
  eni: 'ENI / Profissional Liberal',
  unipessoal: 'Unipessoal Lda',
  socio_unico: 'Unipessoal — Sócio Único',
  lda: 'Sociedade por Quotas (Lda)',
  sa: 'Sociedade Anónima (SA)',
};

/** Ano em texto livre: o valor só é validado ao sair do campo.
 *  Antes, cada tecla era limitada a 1900–2100 — escrever "2009" era impossível
 *  (o primeiro "2" virava 1900). */
function AnoInput({ valor, onChange, className }: { valor?: number; onChange: (v?: number) => void; className: string }) {
  const [texto, setTexto] = useState(valor ? String(valor) : '');
  useEffect(() => { setTexto(valor ? String(valor) : ''); }, [valor]);
  const commit = () => {
    if (!texto.trim()) { onChange(undefined); return; }
    const n = parseInt(texto, 10);
    if (!Number.isFinite(n)) { setTexto(valor ? String(valor) : ''); return; }
    const clamped = Math.max(1900, Math.min(2100, n));
    setTexto(String(clamped));
    onChange(clamped);
  };
  return (
    <input
      inputMode="numeric"
      maxLength={4}
      value={texto}
      onChange={e => setTexto(e.target.value.replace(/\D/g, '').slice(0, 4))}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      className={className}
      placeholder="ex: 2009"
      aria-label="Ano de fundação do escritório"
    />
  );
}

export default function OfficeSettingsView({ office, onOfficeChange, honorarios, onHonorariosChange, role, aCarregar }: Props) {
  const [tab, setTab] = useState<Tab>('escritorio');
  const complete = officeSettingsAreComplete(office);
  const acesso = estadoAcesso(role, can(role, 'gerir-gabinete'), aCarregar);

  if (acesso !== 'permitido') {
    return (
      <div className="h-full overflow-y-auto bg-[#F5F7FA] p-6 md:p-10">
        {acesso === 'a-carregar' ? (
          <div className="max-w-2xl mx-auto rounded-2xl border border-slate-200 bg-white p-6">
            <h1 className="text-[20px] font-[800] text-[#0F172A]">Definições do Escritório</h1>
            <p className="mt-2 flex items-center gap-2 text-[13.5px] font-[600] text-[#64748B]" role="status">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              A verificar permissões do teu perfil…
            </p>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <h1 className="text-[20px] font-[800] text-[#0F172A]">Definições do Escritório</h1>
            <p className="mt-2 text-[13.5px] font-[600] text-amber-900">
              Sem permissão. Só quem pode gerir o gabinete (administrador) pode alterar o branding, os honorários ou restaurar cópias de segurança.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <motion.div
      className="h-full overflow-y-auto bg-[#F5F7FA]"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}
    >
      <div className="max-w-5xl mx-auto p-6 md:p-10 pb-32">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[28px] md:text-[36px] font-[800] tracking-[-1px] text-[#0F172A] leading-tight">Definições do Escritório</h1>
            <p className="text-[14px] text-[#64748B] font-[500] mt-1">Configuração de branding e tabela de honorários — aparece em propostas, contratos e PDFs exportados.</p>
          </div>
          {!complete && (
            <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-[10px]">
              <Info className="w-4 h-4 text-amber-600 shrink-0" />
              <p className="text-[12px] text-amber-900 font-[600]">Faltam dados obrigatórios para emitir contratos.</p>
            </div>
          )}
        </div>

        {/* Tabs */}
        {/* flex-wrap: em telemóvel (390px) as 3 abas não cabiam numa linha e "Cópia de segurança" ficava cortada. */}
        <div className="flex flex-wrap gap-x-1 mb-6 border-b border-[#E2E8F0]" role="tablist">
          <TabButton active={tab === 'escritorio'} onClick={() => setTab('escritorio')} icon={Building2}>Dados do Escritório</TabButton>
          <TabButton active={tab === 'honorarios'} onClick={() => setTab('honorarios')} icon={Calculator}>Tabela de Honorários</TabButton>
          <TabButton active={tab === 'backup'} onClick={() => setTab('backup')} icon={DatabaseBackup}>Cópia de segurança</TabButton>
        </div>

        {tab === 'escritorio' && (
          <EscritorioForm office={office} onChange={onOfficeChange} />
        )}
        {tab === 'honorarios' && (
          <HonorariosForm config={honorarios} onChange={onHonorariosChange} />
        )}
        {tab === 'backup' && <BackupForm onRestored={(s) => onOfficeChange(s)} />}
      </div>
    </motion.div>
  );
}

function TabButton({ active, onClick, icon: Icon, children }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2.5 text-[12px] sm:text-[13px] font-[700] border-b-2 -mb-px transition-colors ${
        active
          ? 'text-[#0F172A] border-[var(--accent)]'
          : 'text-[#64748B] border-transparent hover:text-[#0F172A]'
      }`}
    >
      <Icon className="w-4 h-4" />
      {children}
    </button>
  );
}

// ─── Escritorio Form ────────────────────────────────────────────────────────

function EscritorioForm({ office, onChange }: { office: OfficeSettings; onChange: (s: OfficeSettings) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof OfficeSettings>(k: K, v: OfficeSettings[K]) => onChange({ ...office, [k]: v });

  const [logoBusy, setLogoBusy] = useState(false);

  const onLogoUpload = async (file: File) => {
    setLogoBusy(true);
    try {
      const dataUrl = await downscaleImageToDataURL(file, 1024 * 1024);
      set('logoDataUrl', dataUrl);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Não foi possível carregar a imagem.', 'erro');
    } finally {
      setLogoBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Logo + Cor */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Identidade Visual</h2>
        <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 items-start">
          <div>
            <div
              className="w-[200px] h-[160px] border-2 border-dashed border-[#CBD5E1] rounded-[12px] bg-[#F5F7FA] flex items-center justify-center overflow-hidden"
              aria-label="Pré-visualização do logo"
            >
              {office.logoDataUrl ? (
                <img src={office.logoDataUrl} alt="Logo" className="max-w-full max-h-full object-contain" />
              ) : (
                <ImageIcon className="w-12 h-12 text-[#CBD5E1]" />
              )}
            </div>
            <div className="flex gap-2 mt-3">
              <button
                onClick={() => fileRef.current?.click()}
                disabled={logoBusy}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-[#0F172A] text-white text-[12px] font-[700] rounded-[8px] hover:bg-[#1E293B] transition-colors disabled:opacity-60 disabled:cursor-progress"
              >
                <Upload className="w-3.5 h-3.5" />
                {logoBusy ? 'A otimizar…' : office.logoDataUrl ? 'Substituir' : 'Carregar logo'}
              </button>
              {office.logoDataUrl && !logoBusy && (
                <button
                  onClick={() => set('logoDataUrl', '')}
                  className="px-3 py-2 bg-[#FEF2F2] text-[#B91C1C] text-[12px] font-[700] rounded-[8px] hover:bg-[#FEE2E2] transition-colors"
                  aria-label="Remover logo"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/jpg,image/svg+xml,image/webp,image/gif,image/bmp" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onLogoUpload(f); e.target.value = ''; }} />
            <p className="text-[10px] text-[#94A3B8] mt-2 leading-snug">PNG, JPG, SVG ou WebP. Qualquer tamanho — o sistema otimiza automaticamente. Fundo transparente recomendado.</p>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className={labelCls}>Cor primária do branding</label>
              <div className="flex gap-2 items-center">
                <input type="color" value={office.corPrimaria} onChange={e => set('corPrimaria', e.target.value)} className="w-12 h-10 rounded-[8px] border-2 border-[#E2E8F0] cursor-pointer" />
                <input type="text" value={office.corPrimaria} onChange={e => set('corPrimaria', e.target.value)} className={inputCls + ' max-w-[140px] font-mono'} placeholder='var(--accent)' />
                <div className="w-32 h-10 rounded-[8px] shrink-0 border border-[#E2E8F0]" style={{ backgroundColor: office.corPrimaria }} aria-hidden="true" />
              </div>
              <p className="text-[11px] text-[#64748B] mt-1">Usada em cabeçalhos de proposta, contratos e PDFs.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Apresentação do Escritório — usada na abertura da proposta (onboarding) */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Apresentação do Escritório</h2>
        <p className="text-[12px] text-[#64748B] mb-4">Estes dados abrem a proposta antes do preço — uma breve apresentação que prepara o cliente (onboarding).</p>
        <div className="grid grid-cols-1 gap-4">
          <div className="max-w-[220px]">
            <label className={labelCls}>Ano de fundação</label>
            <AnoInput valor={office.anoFundacao} onChange={v => set('anoFundacao', v)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>A sua história (2–4 frases)</label>
            <textarea value={office.historia || ''} onChange={e => set('historia', e.target.value)} rows={4} maxLength={800} className={inputCls + ' resize-y'} placeholder="ex: Somos um escritório familiar em Fátima desde 2009. Começámos com 10 clientes e hoje acompanhamos mais de 120 empresas da região. Tratamos cada cliente pelo nome — e atendemos o telefone à primeira." />
            <p className="text-[11px] text-[#94A3B8] mt-1">Escreva na sua voz — é este texto que abre a apresentação. {(office.historia || '').length}/800</p>
          </div>
        </div>
      </section>

      {/* Identificação Legal */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Identificação Legal</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4">
          <div className="col-span-2">
            <label className={labelCls}>Tipo de Outorgante</label>
            <div className="grid grid-cols-2 gap-2">
              <RadioCard
                checked={office.tipo === 'individual'}
                onClick={() => set('tipo', 'individual')}
                title="Contabilista Certificado"
                subtitle="A título individual"
              />
              <RadioCard
                checked={office.tipo === 'sociedade'}
                onClick={() => set('tipo', 'sociedade')}
                title="Sociedade de Contabilidade"
                subtitle="Sociedade de Profissionais"
              />
            </div>
          </div>

          <div className="col-span-2">
            <label className={labelCls}>{office.tipo === 'individual' ? 'Nome do Contabilista' : 'Firma / Denominação Social'}</label>
            <input required type="text" value={office.nome} onChange={e => set('nome', e.target.value)} className={inputCls} placeholder={office.tipo === 'individual' ? 'João Pereira da Silva' : 'Pereira & Associados, Lda'} />
          </div>

          <div>
            <label className={labelCls}>{office.tipo === 'individual' ? 'NIF' : 'NIPC'}</label>
            <input required type="text" inputMode="numeric" maxLength={9} value={office.nif} onChange={e => set('nif', e.target.value.replace(/\D/g, '').slice(0, 9))} className={inputCls} placeholder="123456789" />
          </div>

          <div>
            <label className={labelCls}>Nº Cédula Profissional (CC)</label>
            <input type="text" value={office.cedulaProfissional} onChange={e => set('cedulaProfissional', e.target.value)} className={inputCls} placeholder="12345" />
          </div>

          {office.tipo === 'sociedade' && (
            <>
              <div>
                <label className={labelCls}>Nº Inscrição na OCC</label>
                <input type="text" value={office.numeroInscricaoOCC} onChange={e => set('numeroInscricaoOCC', e.target.value)} className={inputCls} placeholder="OCC-12345" />
              </div>
              <div>
                <label className={labelCls}>Representante Legal (gerente/admin.)</label>
                <input type="text" value={office.representanteLegal} onChange={e => set('representanteLegal', e.target.value)} className={inputCls} placeholder="Nome completo" />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Contabilista Responsável (Diretor Técnico)</label>
                <input type="text" value={office.contabilistaResponsavel} onChange={e => set('contabilistaResponsavel', e.target.value)} className={inputCls} placeholder="Nome do CC responsável" />
              </div>
            </>
          )}
        </div>
      </section>

      {/* Contactos */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Contactos & Sede</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4">
          <div className="col-span-2">
            <label className={labelCls}>Morada / Sede Profissional</label>
            <input type="text" value={office.morada} onChange={e => set('morada', e.target.value)} className={inputCls} placeholder="Rua, Avenida..." />
          </div>
          <div>
            <label className={labelCls}>Código Postal</label>
            <input type="text" value={office.codigoPostal} onChange={e => set('codigoPostal', e.target.value)} className={inputCls} placeholder="1000-001" maxLength={8} />
          </div>
          <div>
            <label className={labelCls}>Localidade</label>
            <input type="text" value={office.localidade} onChange={e => set('localidade', e.target.value)} className={inputCls} placeholder="Lisboa" />
          </div>
          <div>
            <label className={labelCls}>Telefone</label>
            <input type="tel" value={office.telefone} onChange={e => set('telefone', e.target.value)} className={inputCls} placeholder="+351 21 000 0000" />
          </div>
          <div>
            <label className={labelCls}>Email</label>
            <input type="email" value={office.email} onChange={e => set('email', e.target.value)} className={inputCls} placeholder="geral@escritorio.pt" />
          </div>
          <div className="col-span-2">
            <label className={labelCls}>Website (opcional)</label>
            <input type="url" value={office.website} onChange={e => set('website', e.target.value)} className={inputCls} placeholder="https://www.escritorio.pt" />
          </div>
        </div>
      </section>

      {/* Pagamentos & Jurídico */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Pagamentos & Jurídico</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4">
          <div className="col-span-2">
            <label className={labelCls}>IBAN para Pagamento de Honorários</label>
            <input type="text" value={office.iban} onChange={e => set('iban', e.target.value.toUpperCase().replace(/\s/g, ''))} className={inputCls + ' font-mono tracking-wider'} placeholder="PT50000000000000000000000" maxLength={25} />
          </div>
          <div className="col-span-2">
            <label className={labelCls}>Foro da Comarca (Cláusula 9.ª do contrato)</label>
            <input type="text" value={office.foroComarca} onChange={e => set('foroComarca', e.target.value)} className={inputCls} placeholder="Lisboa" />
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2 text-[12px] text-[#64748B] font-[600]">
        <Save className="w-3.5 h-3.5" />
        <span>As alterações são guardadas automaticamente.</span>
      </div>
    </div>
  );
}

function BackupForm({ onRestored }: { onRestored: (s: OfficeSettings) => void }) {
  const [aGerar, setAGerar] = useState(false);
  const [aRestaurar, setARestaurar] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'erro'; texto: string } | null>(null);
  const [previsto, setPrevisto] = useState<ReturnType<typeof validarBackup> | null>(null);
  const [nomeFicheiro, setNomeFicheiro] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const exportar = async () => {
    setMsg(null);
    setAGerar(true);
    try {
      const backup = await criarBackupGabinete();
      descarregarBackup(backup);
      const total = Object.values(backup.contagens).reduce((a, b) => a + b, 0);
      setMsg({ kind: 'ok', texto: `Cópia criada: ${total} registo(s) em ${Object.keys(backup.contagens).length} coleções.` });
    } catch (e) {
      setMsg({ kind: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível criar a cópia.' });
    } finally {
      setAGerar(false);
    }
  };

  const lerFicheiro = async (file: File) => {
    setMsg(null);
    setPrevisto(null);
    setNomeFicheiro(file.name);
    try {
      const texto = await file.text();
      const dados = JSON.parse(texto);
      setPrevisto(validarBackup(dados));
    } catch {
      setPrevisto({ ok: false, erro: 'Não consegui ler o ficheiro. Confirme que é um .json exportado pelo Estudo360.' });
    }
  };

  const restaurar = async () => {
    if (!previsto || previsto.ok !== true) return;
    setARestaurar(true);
    setMsg(null);
    try {
      const r = await restaurarBackupGabinete(previsto.backup);
      // O restauro repõe também as definições do escritório: refletir já no ecrã.
      onRestored(loadOfficeSettings());
      setMsg({ kind: 'ok', texto: `${r.importados} registo(s) restaurados e ${r.empresas} empresa(s) na carteira. A sincronização continua em segundo plano.` });
      setPrevisto(null);
      setNomeFicheiro('');
      if (inputRef.current) inputRef.current.value = '';
    } catch (e) {
      setMsg({ kind: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível restaurar.' });
    } finally {
      setARestaurar(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#E2E8F0] rounded-[14px] p-6">
        <h2 className={sectionTitleCls}>Exportar cópia de segurança</h2>
        <p className="text-[13px] text-[#64748B] font-[500] mb-4 max-w-[62ch]">
          Um único ficheiro com a carteira de clientes, fichas, obrigações, tarefas, contactos, documentos e cofre.
          As passwords do cofre mantêm-se cifradas e só abrem com a sua passphrase.
        </p>
        <button
          type="button"
          onClick={exportar}
          disabled={aGerar}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-[800] hover:bg-[var(--accent-strong)] disabled:opacity-60 transition-colors"
        >
          {aGerar ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {aGerar ? 'A preparar…' : 'Exportar gabinete'}
        </button>
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-[14px] p-6">
        <h2 className={sectionTitleCls}>Restaurar a partir de uma cópia</h2>
        <p className="text-[13px] text-[#64748B] font-[500] mb-4 max-w-[62ch]">
          Os registos da cópia são repostos neste gabinete. Nada é apagado: o que já existe é substituído pelo conteúdo do ficheiro.
        </p>
        {/* O input nativo mostra "Choose File / No file chosen" (inglês do browser).
            Fica escondido; o botão e o nome do ficheiro são nossos, em português. */}
        <input
          ref={inputRef}
          id="backup-ficheiro"
          type="file"
          accept="application/json,.json"
          data-testid="backup-file"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void lerFicheiro(f); }}
          className="sr-only"
        />
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] border-2 border-[#E2E8F0] bg-white text-[13px] font-[800] text-[#0F172A] hover:border-[var(--accent)] hover:bg-[#F8FAFC] active:scale-[0.98] transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            <Upload className="w-4 h-4" aria-hidden="true" /> Escolher ficheiro
          </button>
          <span
            className={`min-w-0 max-w-full truncate text-[12.5px] font-[600] ${nomeFicheiro ? 'text-[#0F172A]' : 'text-[#64748B]'}`}
            aria-live="polite"
            title={nomeFicheiro || undefined}
          >
            {nomeFicheiro || 'Nenhum ficheiro escolhido'}
          </span>
        </div>
        <p className="mt-1.5 text-[11.5px] font-[500] text-[#64748B]">Só ficheiros .json exportados pelo Estudo360 (botão Exportar gabinete).</p>

        {previsto && previsto.ok === false && (
          <div className="mt-4 flex items-start gap-2 p-3 rounded-[10px] bg-red-50 border border-red-200">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <p className="text-[12.5px] text-red-900 font-[600]">{nomeFicheiro}: {previsto.erro}</p>
          </div>
        )}

        {previsto && previsto.ok === true && (
          <div className="mt-4 rounded-[10px] border border-[#E2E8F0] overflow-hidden">
            <div className="px-3 py-2 bg-[#F8FAFC] flex items-center gap-2 text-[12px] font-[700] text-[#0F172A]">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Cópia válida · {previsto.backup.gabinete.nome}
            </div>
            <div className="px-3 py-2 text-[12px] text-[#64748B] font-[500]">
              Criada em {new Date(previsto.backup.criadoEm).toLocaleString('pt-PT')}.
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 px-3 pb-3">
              {resumoBackup(previsto.backup).map((r) => (
                <div key={r.label} className="flex justify-between text-[12px]">
                  <span className="text-[#64748B] font-[500] truncate">{r.label}</span>
                  <span className="font-[700] text-[#0F172A] tabular-nums">{r.valor}</span>
                </div>
              ))}
            </div>
            <div className="px-3 py-3 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={restaurar}
                disabled={aRestaurar}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#0F172A] text-white text-[13px] font-[800] hover:bg-[#1E293B] disabled:opacity-60 transition-colors"
              >
                {aRestaurar ? <Loader2 className="w-4 h-4 animate-spin" /> : <DatabaseBackup className="w-4 h-4" />}
                {aRestaurar ? 'A restaurar…' : 'Restaurar neste gabinete'}
              </button>
            </div>
          </div>
        )}
      </div>

      {msg && (
        <div
          role="status"
          className={`flex items-start gap-2 p-3 rounded-[10px] border ${msg.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}
        >
          {msg.kind === 'ok' ? <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
          <p className="text-[12.5px] font-[600]">{msg.texto}</p>
        </div>
      )}
    </div>
  );
}

function RadioCard({ checked, onClick, title, subtitle }: { checked: boolean; onClick: () => void; title: string; subtitle: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={checked}
      className={`text-left p-3 rounded-[10px] border-2 transition-all ${
        checked ? 'border-[var(--accent)] bg-[var(--accent)]/5' : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
      }`}
    >
      <div className="flex items-center gap-2">
        <span className={`w-4 h-4 rounded-full border-2 ${checked ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[#CBD5E1]'}`} aria-hidden="true" />
        <span className="text-[13px] font-[700] text-[#0F172A]">{title}</span>
      </div>
      <p className="text-[11px] text-[#64748B] font-[500] mt-1 pl-6">{subtitle}</p>
    </button>
  );
}

// ─── Honorarios Form ────────────────────────────────────────────────────────

function HonorariosForm({ config, onChange }: { config: HonorariosConfig; onChange: (c: HonorariosConfig) => void }) {
  const set = <K extends keyof HonorariosConfig>(k: K, v: HonorariosConfig[K]) => onChange({ ...config, [k]: v });
  const setBase = (tipo: TipoEntidadeCliente, v: number) =>
    onChange({ ...config, baseMensal: { ...config.baseMensal, [tipo]: v } });
  const setEscalao = (i: number, patch: Partial<HonorariosConfig['escaloesFaturacao'][number]>) => {
    const next = [...config.escaloesFaturacao]; next[i] = { ...next[i], ...patch }; set('escaloesFaturacao', next);
  };
  const setServico = (i: number, patch: Partial<HonorariosConfig['servicosExtra'][number]>) => {
    const next = [...config.servicosExtra]; next[i] = { ...next[i], ...patch }; set('servicosExtra', next);
  };
  const addServico = () => set('servicosExtra', [
    ...config.servicosExtra,
    { id: `custom-${Date.now()}`, nome: 'Novo serviço', descricao: '', precoMensal: 0, ativoPorDefeito: false },
  ]);
  const removeServico = (i: number) => set('servicosExtra', config.servicosExtra.filter((_, idx) => idx !== i));

  return (
    <div className="space-y-8">
      {/* Exportar a tabela para Excel — usada na proposta e na reunião com o cliente */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded-[12px] px-4 py-3">
        <p className="text-[12px] text-[#64748B] font-[500] max-w-[62ch]">
          Exporta a tabela completa — mensalidades, escalões de faturação, serviços extra e exemplos — para um ficheiro Excel.
        </p>
        <button
          type="button"
          onClick={() => downloadHonorariosExcel(config)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-[800] hover:bg-[var(--accent-strong)] transition-colors"
        >
          <Download className="w-4 h-4" />
          Exportar tabela de honorários
        </button>
      </div>

      {/* Mensalidade por tipo de entidade */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Mensalidade Base por Tipo de Entidade</h2>
        <p className="text-[12px] text-[#64748B] mb-4">Valor mensal base (€), antes de funcionários extra e majorações de faturação.</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(Object.keys(config.baseMensal) as TipoEntidadeCliente[]).map(tipo => (
            <div key={tipo} className="flex items-center gap-3 p-3 bg-[#F5F7FA] rounded-[10px]">
              <label htmlFor={`base-${tipo}`} className="text-[13px] font-[700] text-[#0F172A] flex-1">{TIPO_LABELS[tipo]}</label>
              <div className="flex items-center gap-1">
                <input id={`base-${tipo}`} required type="number" min={0} step={5} value={config.baseMensal[tipo] === 0 ? '' : config.baseMensal[tipo]} onChange={e => setBase(tipo, Number(e.target.value) || 0)} className={inputCls + ' w-24 text-right'} />
                <span className="text-[12px] font-[700] text-[#64748B]">€/mês</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Colaboradores */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Colaboradores</h2>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>Colaboradores incluídos no valor base</label>
            <input required type="number" min={0} value={config.funcionariosIncluidos === 0 ? '' : config.funcionariosIncluidos} onChange={e => set('funcionariosIncluidos', Number(e.target.value) || 0)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Acréscimo €/mês por funcionário adicional</label>
            <input required type="number" min={0} step={1} value={config.acrescimoPorFuncionario === 0 ? '' : config.acrescimoPorFuncionario} onChange={e => set('acrescimoPorFuncionario', Number(e.target.value) || 0)} className={inputCls} />
          </div>
        </div>
      </section>

      {/* Escalões */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <h2 className={sectionTitleCls}>Majoração por Volume de Faturação</h2>
        <div className="space-y-2">
          {config.escaloesFaturacao.map((e, i) => (
            <div key={i} className="grid grid-cols-[1fr_140px_140px] gap-2 items-center">
              <input type="text" value={e.descricao} onChange={ev => setEscalao(i, { descricao: ev.target.value })} className={inputCls} />
              <input type="number" min={0} step={1000} value={e.minFaturacao === 0 ? '' : e.minFaturacao} onChange={ev => setEscalao(i, { minFaturacao: Number(ev.target.value) || 0 })} className={inputCls + ' text-right'} placeholder="Min (€)" />
              <input type="number" min={0} step={5} value={e.acrescimoMensal === 0 ? '' : e.acrescimoMensal} onChange={ev => setEscalao(i, { acrescimoMensal: Number(ev.target.value) || 0 })} className={inputCls + ' text-right'} placeholder="Acrésc. €/mês" />
            </div>
          ))}
        </div>
      </section>

      {/* Serviços Extra */}
      <section className="bg-white rounded-[16px] border border-[#E2E8F0] p-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className={sectionTitleCls + ' mb-0'}>Catálogo de Serviços Extra</h2>
          <button onClick={addServico} className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--accent)] text-white text-[12px] font-[700] rounded-[8px] hover:bg-[var(--accent-strong)] transition-colors">
            <Plus className="w-3.5 h-3.5" /> Adicionar
          </button>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_2fr_100px_100px_36px] gap-2 px-2 text-[10px] font-[800] uppercase tracking-[0.5px] text-[#94A3B8]">
            <span>Nome *</span>
            <span>Descrição</span>
            <span>Preço *</span>
            <span>Default</span>
            <span />
          </div>
          {config.servicosExtra.map((s, i) => (
            <div key={s.id} className="grid grid-cols-[1fr_2fr_100px_100px_36px] gap-2 items-center p-2 bg-[#F5F7FA] rounded-[10px]">
              <input required type="text" value={s.nome} onChange={e => setServico(i, { nome: e.target.value })} className={inputCls} placeholder="Nome" aria-label={`Serviço ${i + 1} — nome`} />
              <input type="text" value={s.descricao} onChange={e => setServico(i, { descricao: e.target.value })} className={inputCls} placeholder="Descrição" aria-label={`Serviço ${i + 1} — descrição`} />
              <input required type="number" min={0} step={5} value={s.precoMensal === 0 ? '' : s.precoMensal} onChange={e => setServico(i, { precoMensal: Number(e.target.value) || 0 })} className={inputCls + ' text-right'} placeholder="€/mês" aria-label={`Serviço ${i + 1} — preço mensal`} />
              <label className="flex items-center justify-center gap-1 text-[11px] font-[700] text-[#475569] cursor-pointer">
                <input type="checkbox" checked={s.ativoPorDefeito} onChange={e => setServico(i, { ativoPorDefeito: e.target.checked })} className="w-4 h-4 accent-[var(--accent)]" />
                Default
              </label>
              <button onClick={() => removeServico(i)} className="p-2 text-[#B91C1C] hover:bg-[#FEF2F2] rounded-[6px] transition-colors" aria-label="Remover">
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>


    </div>
  );
}

// ─── Auto-redimensionamento de imagens ─────────────────────────────────────
//
// Aceita qualquer tamanho/formato suportado pelo navegador (PNG, JPG, WebP, SVG)
// e devolve um Data URL com o ficheiro decodificado a caber em `maxBytes` bytes
// (binário). SVG passa direto (vetorial, normalmente pequeno). Bitmaps são
// re-encodados em canvas com dimensão progressivamente menor até caber.
//
// Preserva transparência: começa em PNG; se mesmo a 640px ainda não couber,
// converte para JPEG (mais compacto, sem alfa).
function fileToDataURL(file: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result || ''));
    r.onerror = () => rej(new Error('Não foi possível ler o ficheiro.'));
    r.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Ficheiro de imagem inválido.'));
    img.src = dataUrl;
  });
}

// Tamanho do conteúdo binário codificado em base64 dentro de um data URL.
function dataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  // base64: cada 4 chars → 3 bytes (descontando padding '=')
  const padding = (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  return Math.floor((b64.length * 3) / 4) - padding;
}

async function downscaleImageToDataURL(file: File, maxBytes: number): Promise<string> {
  // SVG rasteriza-se para PNG já no upload: os PDFs jsPDF não desenham
  // vetorial — um logo SVG guardado tal-e-qual saía invisível nos documentos.
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    const original = await fileToDataURL(file);
    try {
      const img = await loadImage(original);
      const iw = img.naturalWidth || 1024;
      const ih = img.naturalHeight || 1024;
      const scale = Math.min(1, 1024 / Math.max(iw, ih));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(iw * scale));
      canvas.height = Math.max(1, Math.round(ih * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return original;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch {
      return original;
    }
  }

  // Carrega para um <img> sem alocar memória extra.
  const originalDataUrl = await fileToDataURL(file);
  const img = await loadImage(originalDataUrl);

  // Caminho rápido: se já é pequeno e não precisa de mexer, devolve o original.
  if (file.size <= maxBytes) {
    return originalDataUrl;
  }

  const wantsAlpha = file.type === 'image/png' || /\.png$/i.test(file.name);
  const MAX_WIDTH = 1600;
  let format: 'png' | 'jpeg' = wantsAlpha ? 'png' : 'jpeg';
  let quality = 0.92;
  let maxW = Math.min(MAX_WIDTH, img.naturalWidth);
  let out = '';

  // Até 10 iterações é mais que suficiente para convergir.
  for (let i = 0; i < 10; i++) {
    const scale = Math.min(1, maxW / img.naturalWidth);
    const w = Math.max(64, Math.round(img.naturalWidth * scale));
    const h = Math.max(64, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('O navegador não suporta canvas para redimensionar a imagem.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    out = canvas.toDataURL(`image/${format}`, quality);
    if (dataUrlBytes(out) <= maxBytes) return out;

    // Estratégia de redução: primeiro tenta diminuir resolução,
    // depois qualidade JPEG; finalmente converte PNG → JPEG se ainda for grande.
    if (format === 'png' && maxW <= 640) {
      format = 'jpeg';
      quality = 0.85;
      maxW = Math.min(MAX_WIDTH, img.naturalWidth);
    } else if (format === 'jpeg' && quality > 0.55) {
      quality = Math.max(0.55, quality - 0.1);
    } else {
      maxW = Math.max(256, Math.round(maxW * 0.8));
    }
  }
  // Devolve a última tentativa mesmo que esteja acima — é o melhor possível.
  return out;
}

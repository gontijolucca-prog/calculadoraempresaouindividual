/**
 * Painel "O que mudou" — abre SEMPRE que a pessoa entra na aplicação,
 * por cima de tudo. Não fecha com X, ESC nem clique fora: só com o botão
 * "Entendi, continuar". A checkbox "Não mostrar novamente esta atualização"
 * dispensa SÓ a versão atual, neste computador.
 */
import { useEffect, useRef, useState } from 'react';
import { Sparkles, ChevronDown, ArrowRight } from 'lucide-react';
import {
  NOVIDADES, ultimaNovidade, ocultarNovidade,
  type ItemNovidade, type VersaoNovidades,
} from '../data/novidades';

interface NovidadesModalProps {
  open: boolean;
  onFechar: () => void;
  onIrParaVista: (vista: string) => void;
}

const TIPO_ESTILO: Record<ItemNovidade['tipo'], { barra: string; selo: string; texto: string }> = {
  nova: { barra: 'bg-[var(--accent)]', selo: 'bg-[var(--accent)]/10 text-[var(--accent-strong)]', texto: 'Nova' },
  correcao: { barra: 'bg-amber-500', selo: 'bg-amber-50 text-amber-800', texto: 'Correção' },
  melhoria: { barra: 'bg-emerald-500', selo: 'bg-emerald-50 text-emerald-800', texto: 'Melhoria' },
};

function BlocoItem({ item, onIrParaVista }: { key?: string; item: ItemNovidade; onIrParaVista: (vista: string) => void }) {
  const e = TIPO_ESTILO[item.tipo];
  return (
    <article className="flex gap-3 rounded-[14px] border border-slate-200 bg-white p-4">
      <span aria-hidden className={`w-1.5 shrink-0 rounded-full ${e.barra}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <h4 className="text-[14px] font-[800] text-[#0B1D2D] leading-snug">{item.titulo}</h4>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-[800] uppercase tracking-[0.5px] ${e.selo}`}>
            {e.texto}
          </span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-slate-600">
          <strong className="font-[700] text-slate-500">Antes: </strong>{item.antes}
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-800">
          <strong className="font-[700] text-emerald-800">Agora: </strong>{item.agora}
        </p>
        {item.onde && (
          <button
            type="button"
            onClick={() => onIrParaVista(item.onde!.vista)}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--accent)]/10 px-3 py-2 text-[12.5px] font-[700] text-[var(--accent-strong)] hover:bg-[var(--accent)]/15 active:scale-[0.98] transition-all"
          >
            {item.onde.rotulo} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}

function BlocoVersao({
  versao, aberta, onAlternar, onIrParaVista,
}: {
  versao: VersaoNovidades;
  aberta: boolean;
  onAlternar: () => void;
  onIrParaVista: (vista: string) => void;
  key?: string;
}) {
  return (
    <div className="rounded-[14px] border border-slate-200 bg-slate-50/60 overflow-hidden">
      <button
        type="button"
        onClick={onAlternar}
        aria-expanded={aberta}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-[800] text-[#0B1D2D] truncate">{versao.titulo}</span>
          <span className="block text-[11px] font-[600] text-slate-500">{versao.data}</span>
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${aberta ? 'rotate-180' : ''}`} />
      </button>
      {aberta && (
        <div className="px-3 pb-3 space-y-2.5">
          {versao.itens.map((item) => (
            <BlocoItem key={item.titulo} item={item} onIrParaVista={onIrParaVista} />
          ))}
        </div>
      )}
    </div>
  );
}

export function NovidadesModal({ open, onFechar, onIrParaVista }: NovidadesModalProps) {
  const ultima = ultimaNovidade();
  const anteriores = NOVIDADES.slice(1);
  const [naoMostrar, setNaoMostrar] = useState(false);
  const [abertas, setAbertas] = useState<string[]>([]);
  const botaoRef = useRef<HTMLButtonElement>(null);

  // Cada abertura é um carregamento novo: a checkbox começa sempre desmarcada.
  useEffect(() => {
    if (open) {
      setNaoMostrar(false);
      setAbertas([]);
      // Leva o foco para o botão principal (teclado / leitor de ecrã).
      const t = window.setTimeout(() => botaoRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [open ]);

  if (!open) return null;

  const confirmar = () => {
    if (naoMostrar) ocultarNovidade(ultima.id);
    onFechar();
  };

  const irParaVista = (vista: string) => {
    if (naoMostrar) ocultarNovidade(ultima.id);
    onIrParaVista(vista);
  };

  const alternar = (id: string) =>
    setAbertas((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="novidades-titulo"
      onKeyDown={(e) => {
        // Tab fica preso dentro do painel (ESC/clique fora não fecham, por desenho).
        if (e.key !== 'Tab') return;
        const f = [...e.currentTarget.querySelectorAll('button, input, a[href]')].filter(el => !(el as HTMLInputElement).disabled) as HTMLElement[];
        if (!f.length) return;
        const first = f[0]; const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }}
      className="fixed inset-0 z-[1000] flex items-end sm:items-center justify-center sm:p-6 bg-[#0B1D2D]/60 backdrop-blur-sm"
    >
      <div className="w-full sm:max-w-2xl max-h-[94vh] sm:max-h-[88vh] flex flex-col overflow-hidden bg-white rounded-t-[20px] sm:rounded-[20px] shadow-2xl">
        {/* Cabeçalho — mesmo gradiente da recomendação do enquadramento */}
        <div
          className="shrink-0 px-5 sm:px-6 pt-5 pb-4 text-white"
          style={{ background: 'linear-gradient(135deg, #0B1D2D 0%, var(--accent) 100%)' }}
        >
          <p className="flex items-center gap-1.5 text-[10.5px] font-[800] uppercase tracking-[1.5px] text-white/60">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" /> O que mudou
          </p>
          <h2 id="novidades-titulo" className="mt-1 text-[20px] font-[800] leading-tight">
            {ultima.titulo}
          </h2>
          <p className="mt-1 text-[13px] font-[500] leading-relaxed text-white/85">{ultima.resumo}</p>
        </div>

        {/* Corpo com scroll */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3 bg-[#F5F7FA]">
          {ultima.itens.map((item) => (
            <BlocoItem key={item.titulo} item={item} onIrParaVista={irParaVista} />
          ))}

          {anteriores.length > 0 && (
            <div className="pt-1">
              <p className="px-1 pb-2 text-[10.5px] font-[800] uppercase tracking-[1px] text-slate-400">
                Versões anteriores
              </p>
              <div className="space-y-2">
                {anteriores.map((v) => (
                  <BlocoVersao
                    key={v.id}
                    versao={v}
                    aberta={abertas.includes(v.id)}
                    onAlternar={() => alternar(v.id)}
                    onIrParaVista={irParaVista}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Rodapé: checkbox + ação única */}
        <div className="shrink-0 border-t border-slate-200 bg-white px-4 sm:px-5 py-3.5">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={naoMostrar}
              onChange={(e) => setNaoMostrar(e.target.checked)}
              className="mt-0.5 w-4 h-4 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12.5px] font-[600] leading-snug text-slate-600">
              Não mostrar novamente esta atualização
            </span>
          </label>
          <button
            ref={botaoRef}
            type="button"
            onClick={confirmar}
            className="mt-3 w-full rounded-[12px] bg-[var(--accent)] px-4 py-3 text-[14px] font-[800] text-white hover:bg-[var(--accent-strong)] active:scale-[0.99] transition-all"
          >
            Entendi, continuar
          </button>
          <p className="mt-2 text-center text-[11px] font-[500] text-slate-400">
            Versão {ultima.id} · {ultima.data}
          </p>
        </div>
      </div>
    </div>
  );
}

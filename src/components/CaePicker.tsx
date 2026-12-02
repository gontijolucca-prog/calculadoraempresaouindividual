/**
 * Seletor de CAE com pesquisa pelo nome da profissão.
 *
 * Escrever "padaria", "contabilidade" ou "62020" filtra a lista oficial
 * (CAE Rev.4 do INE). Escolher uma linha preenche o código e a descrição.
 * Também aceita códigos fora da lista (clientes antigos em Rev.3): escrever
 * 5 dígitos e sair do campo guarda o código tal como está.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ChevronDown } from 'lucide-react';
import { carregarCae, etiquetaCae, filtrarCae, type CaeItem } from '../lib/cae';

interface Props {
  codigo: string;
  descricao?: string;
  onChange: (codigo: string, descricao: string) => void;
  className?: string;
  placeholder?: string;
  required?: boolean;
  ariaLabel?: string;
  /** Mostra o código à esquerda do campo (compacto). */
  id?: string;
}

export default function CaePicker({
  codigo, descricao, onChange, className = '', placeholder = 'Pesquisar atividade (ex: padaria, contabilidade)…',
  required = false, ariaLabel = 'CAE — código da atividade económica', id,
}: Props) {
  const [lista, setLista] = useState<CaeItem[] | null>(null);
  const [termo, setTermo] = useState('');
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Carrega a lista só quando o utilizador abre o seletor.
  useEffect(() => {
    if (!aberto || lista) return;
    let vivo = true;
    carregarCae().then((l) => { if (vivo) setLista(l); }).catch(() => {});
    return () => { vivo = false; };
  }, [aberto, lista]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) fechar();
    };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  });

  const resultados = useMemo(
    () => (lista ? filtrarCae(lista, termo, 40) : []),
    [lista, termo],
  );

  const fechar = () => {
    setAberto(false);
    // Código escrito à mão (ex.: Rev.3) fica guardado sem descrição oficial.
    const digitos = termo.trim();
    if (/^\d{5}$/.test(digitos) && digitos !== codigo) onChange(digitos, '');
    setTermo('');
  };

  const escolher = (item: CaeItem) => {
    onChange(item.codigo, item.descricao);
    setAberto(false);
    setTermo('');
  };

  const valorVisivel = aberto
    ? termo
    : (codigo ? (descricao ? `${codigo} — ${descricao}` : codigo) : '');

  useEffect(() => { setAtivo(0); }, [termo]);

  useEffect(() => {
    if (!aberto) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${ativo}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [ativo, aberto]);

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input
          id={id}
          role="combobox"
          aria-expanded={aberto}
          aria-controls="cae-listbox"
          aria-autocomplete="list"
          aria-label={ariaLabel}
          required={required}
          autoComplete="off"
          value={valorVisivel}
          placeholder={placeholder}
          className={`${className} pl-9 pr-9`}
          onFocus={() => { setAberto(true); setTermo(''); }}
          onChange={(e) => { setAberto(true); setTermo(e.target.value); }}
          onBlur={() => { /* fecho por clique fora; Tab também fecha */ }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setAberto(true);
              setAtivo((i) => Math.min(i + 1, resultados.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setAtivo((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') {
              if (aberto && resultados[ativo]) { e.preventDefault(); escolher(resultados[ativo]); }
            } else if (e.key === 'Escape') {
              setAberto(false); setTermo('');
            } else if (e.key === 'Tab') {
              fechar();
            }
          }}
        />
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
      </div>

      {aberto && (
        <ul
          id="cae-listbox"
          ref={listRef}
          role="listbox"
          aria-label="Atividades económicas (CAE Rev.4)"
          className="absolute z-50 mt-1 max-h-[280px] w-full overflow-auto rounded-xl border border-zinc-200 bg-white py-1 shadow-xl"
        >
          {!lista && <li className="px-3 py-2 text-sm text-zinc-500">A carregar a lista do INE…</li>}
          {lista && resultados.length === 0 && (
            <li className="px-3 py-2 text-sm text-zinc-500">Sem resultados. Pode escrever o código de 5 dígitos.</li>
          )}
          {resultados.map((item, i) => (
            <li
              key={item.codigo}
              data-idx={i}
              role="option"
              aria-selected={i === ativo}
              onMouseEnter={() => setAtivo(i)}
              onMouseDown={(e) => { e.preventDefault(); escolher(item); }}
              className={`cursor-pointer px-3 py-2 text-sm ${i === ativo ? 'bg-[#E8F1FB]' : ''}`}
            >
              <span className="mr-2 font-mono text-xs font-semibold text-[#0B57D0]">{item.codigo}</span>
              <span className="text-zinc-700">{item.descricao}</span>
            </li>
          ))}
          {lista && (
            <li className="border-t border-zinc-100 px-3 py-1.5 text-[10px] text-zinc-400">
              Fonte: INE · CAE Rev.4 ({lista.length} atividades)
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export { etiquetaCae };

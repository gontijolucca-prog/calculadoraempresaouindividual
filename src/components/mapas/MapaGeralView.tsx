import React from 'react';
import { Calendar, Table2, Users } from 'lucide-react';
import { Dashboard } from './Dashboard';
import { MapaControloView } from './MapaControloView';
import { MapaRHView } from './MapaRHView';
import type { GabineteCliente, Tarefa, Obrigacao, CofreEntrada } from '../../lib/gabinete';
import type { GabTab } from '../../GabineteHub';

interface Props {
  clientes: GabineteCliente[];
  tarefas: Tarefa[];
  obrigacoes: Obrigacao[];
  cofre: CofreEntrada[];
  onGo: (t: GabTab) => void;
  canEdit?: boolean;
}

const SECCOES = [
  { id: 'mapa-geral-fiscal', label: 'Mapa Fiscal', Icon: Calendar },
  { id: 'mapa-geral-controlo', label: 'Mapa de contabilidade', Icon: Table2 },
  { id: 'mapa-geral-rh', label: 'Mapa RH', Icon: Users },
] as const;

/**
 * Mapa Geral: os 3 mapas do Gabinete juntos numa só tab, por esta ordem —
 * Fiscal, Contabilidade, RH. Reutiliza os componentes existentes com os
 * mesmos dados/props das tabs separadas, por isso editar aqui edita lá
 * (mesma fonte Firestore, mesma célula).
 */
export function MapaGeralView({ clientes, tarefas, obrigacoes, cofre, onGo, canEdit = true }: Props) {
  const irPara = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-10">
      <nav aria-label="Mapas do Mapa Geral" className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-[800] uppercase tracking-[1.2px] text-zinc-500">Mapa Geral — ir para</span>
        {SECCOES.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => irPara(id)}
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300 bg-white px-3 py-1.5 text-[12px] font-[700] text-zinc-700 transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <section id="mapa-geral-fiscal" aria-label="Mapa Fiscal" className="scroll-mt-20">
        <Dashboard clientes={clientes} tarefas={tarefas} obrigacoes={obrigacoes} cofre={cofre} onGo={onGo} canEdit={canEdit} />
      </section>

      <section id="mapa-geral-controlo" aria-label="Mapa de contabilidade" className="scroll-mt-20">
        <MapaControloView clientes={clientes} obrigacoes={obrigacoes} canEdit={canEdit} />
      </section>

      <section id="mapa-geral-rh" aria-label="Mapa RH" className="scroll-mt-20">
        <MapaRHView clientes={clientes} obrigacoes={obrigacoes} canEdit={canEdit} />
      </section>
    </div>
  );
}

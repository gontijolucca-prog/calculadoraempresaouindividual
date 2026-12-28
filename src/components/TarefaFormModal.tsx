import { useEffect } from 'react';
import type { GabineteCliente, Tarefa } from '../lib/gabineteTipos';
import { dataInput, msDeInputDate, normalizarHora } from '../lib/tarefaEdit';

/**
 * Formulário de tarefa/lembrete partilhado pela Agenda (e pela TarefasView,
 * que fica no Gabinete para poder ser restaurada sem reescrever nada).
 * Controlado: quem usa guarda o `form` e grava com `prepararTarefa` + `upsertTarefa`.
 */
export function TarefaFormModal({
  form, onChange, onSave, onClose, clientes, activeEmpresaId,
}: {
  form: Partial<Tarefa>;
  onChange: (f: Partial<Tarefa>) => void;
  onSave: () => void;
  onClose: () => void;
  clientes: Pick<GabineteCliente, 'id' | 'nome'>[];
  activeEmpresaId?: string | null;
}) {
  const set = (patch: Partial<Tarefa>) => onChange({ ...form, ...patch });
  const dataMs = typeof form.dataVencimento === 'number' ? form.dataVencimento : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-30 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={form.id ? 'Editar tarefa' : 'Nova tarefa'}
        className="w-full max-w-[560px] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white rounded-2xl p-6 border border-zinc-200 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-semibold">{form.id ? 'Editar tarefa' : 'Nova tarefa'}</h3>
        <p className="text-sm text-zinc-500">Preenche os campos. Fica guardada no gabinete e aparece na Agenda e na lista.</p>
        <div className="grid grid-cols-1 gap-3 mt-4">
          <div>
            <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Título <span className="text-red-500">*</span></label>
            <input required value={form.titulo || ''} onChange={(e) => set({ titulo: e.target.value })} placeholder="ex: Pedir documentos em falta" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm" />
          </div>
          <textarea value={form.descricao || ''} onChange={(e) => set({ descricao: e.target.value })} placeholder="Descrição (opcional)" rows={2} className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Cliente</label>
              <select value={(form.clienteId as string) || activeEmpresaId || ''} onChange={(e) => set({ clienteId: e.target.value || undefined })} className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm">
                <option value="">Sem cliente (gabinete)</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Data</label>
              <input
                type="date"
                value={dataInput(dataMs)}
                onChange={(e) => {
                  const ms = e.target.value ? msDeInputDate(e.target.value) : undefined;
                  onChange({ ...form, dataVencimento: ms, ...(ms ? {} : { horaVencimento: undefined }) });
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Hora</label>
              <input
                type="time"
                aria-label="Hora"
                value={normalizarHora(form.horaVencimento) || ''}
                disabled={!dataMs}
                onChange={(e) => set({ horaVencimento: e.target.value || undefined })}
                className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm disabled:bg-zinc-50 disabled:text-zinc-400"
              />
            </div>
          </div>
          <p className="text-[11.5px] text-zinc-500 -mt-1">
            A hora é opcional. Com hora, o aviso no computador dispara quando chegar a essa hora (com as notificações ligadas).
          </p>
          <div className="grid grid-cols-3 gap-3">
            <select aria-label="Tipo" value={form.tipo || 'tarefa'} onChange={(e) => set({ tipo: e.target.value as Tarefa['tipo'] })} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="tarefa">Tarefa</option><option value="lembrete">Lembrete</option><option value="obrigacao">Obrigação</option></select>
            <select aria-label="Prioridade" value={form.prioridade || 'media'} onChange={(e) => set({ prioridade: e.target.value as Tarefa['prioridade'] })} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="baixa">Baixa</option><option value="media">Média</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select>
            <select aria-label="Estado" value={form.estado || 'todo'} onChange={(e) => set({ estado: e.target.value as Tarefa['estado'] })} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="todo">A fazer</option><option value="doing">Em curso</option><option value="done">Feito</option><option value="atrasada">Atrasada</option></select>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-6">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-zinc-200 text-sm">Cancelar</button>
          <button type="button" onClick={onSave} className="px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium">Guardar tarefa</button>
        </div>
      </div>
    </div>
  );
}

export default TarefaFormModal;

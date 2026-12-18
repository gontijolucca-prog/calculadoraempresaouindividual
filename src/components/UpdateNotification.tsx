/**
 * Aviso de nova versão em modal centrado no ecrã.
 * Em condições normais a app recarrega sozinha (sem edições de documento por
 * guardar); este modal só aparece quando há trabalho por guardar ou quando a
 * recarga automática foi travada pela proteção anti-ciclo.
 */

import {RefreshCw, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {manualReload} from '../lib/version-checker';

interface UpdateNotificationProps {
  show: boolean;
  hasUnsavedEdits: boolean;
  onDismiss: () => void;
}

export function UpdateNotification({
  show,
  hasUnsavedEdits,
  onDismiss,
}: UpdateNotificationProps) {
  const [isVisible, setIsVisible] = useState(show);
  const [aAtualizar, setAAtualizar] = useState(false);

  useEffect(() => {
    setIsVisible(show);
    if (show) setAAtualizar(false);
  }, [show]);

  if (!isVisible) return null;

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="update-title">
      <button
        type="button"
        aria-label="Fechar notificação"
        onClick={onDismiss}
        className="absolute inset-0 bg-[#0B1D2D]/45 backdrop-blur-[2px] cursor-default"
      />
      <div className="relative w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[20px] border border-[var(--accent)]/40 bg-white p-6 shadow-2xl text-center">
        <button
          type="button"
          onClick={onDismiss}
          className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-[#525C66] hover:text-[#0B1D2D] hover:bg-slate-100 transition-colors"
          aria-label="Fechar notificação"
        >
          <X size={18} />
        </button>
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)]/10 text-[var(--accent)]">
          <RefreshCw size={22} strokeWidth={2.4} />
        </span>
        <h3 id="update-title" className="text-[17px] font-[800] text-[#0B1D2D]">Nova versão disponível</h3>
        <p className="text-[13px] leading-relaxed text-[#525C66] mt-1.5">
          {hasUnsavedEdits
            ? 'Tens um documento em edição por guardar. Termina e guarda primeiro — depois carrega em Atualizar agora para passares à versão mais recente.'
            : 'Há uma versão mais recente do Estudo 360. Carrega em Atualizar agora para passares a essa versão.'}
        </p>
        <button
          type="button"
          disabled={aAtualizar}
          onClick={() => { setAAtualizar(true); manualReload(); }}
          className="w-full mt-4 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[12px] bg-[var(--accent)] text-white text-[14px] font-[800] hover:bg-[var(--accent-strong)] active:scale-[0.98] disabled:opacity-70 transition-all"
        >
          <RefreshCw size={16} strokeWidth={2.6} className={aAtualizar ? 'animate-spin' : ''} /> {aAtualizar ? 'A atualizar…' : 'Atualizar agora'}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-2.5 text-[12px] font-[600] text-[#94A3B8] underline underline-offset-2 hover:text-[#525C66] transition-colors"
        >
          Continuar por agora
        </button>
      </div>
    </div>
  );
}

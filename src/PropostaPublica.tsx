/**
 * Página pública da proposta (`/p/<slug>`) — sem login.
 *
 * Lê o snapshot em `publicPropostas/<slug>`; se expirou ou foi revogado mostra
 * apenas o aviso, nunca o conteúdo. Renderiza o template guardado (ou, em
 * snapshots antigos sem `template`, o fallback pelo `tema`).
 */
import React, { useEffect, useState } from 'react';
import { Loader2, Printer, Clock } from 'lucide-react';
import { DeckCards, DeckPrintRoot, DeckPrintStyles } from './components/deck/DeckRenderer';
import { loadPublicDeck, type PublicDeck } from './lib/deck/store';
import { resolveTemplateId } from './lib/deck/templates';
import { toMillis } from './lib/deck/share';

interface Props {
  slug: string;
}

export default function PropostaPublica({ slug }: Props) {
  const [deck, setDeck] = useState<PublicDeck | null>(null);
  const [reason, setReason] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    document.title = 'Proposta';
    loadPublicDeck(slug).then((r) => {
      if (!alive) return;
      setDeck(r.deck);
      setReason(r.reason);
      setLoading(false);
      if (r.deck) document.title = `${r.deck.titulo} · ${r.deck.escritorio?.nome?.trim() || 'Escritório'}`;
    });
    return () => { alive = false; };
  }, [slug]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#E5E2DC] text-[#64748B]">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!deck) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#E5E2DC] px-4">
        <div className="bg-white rounded-2xl border border-[#E2E8F0] p-8 max-w-[440px] text-center">
          <Clock className="w-8 h-8 text-[#94A3B8] mx-auto" />
          <h1 className="mt-3 text-[18px] font-[800] text-[#0F172A]">
            {reason === 'expirada' ? 'Proposta expirada' : 'Proposta indisponível'}
          </h1>
          <p className="mt-1.5 text-[13px] text-[#64748B] font-[500]">
            Este link já não está ativo. Pede uma nova proposta ao escritório.
          </p>
        </div>
      </div>
    );
  }

  const brand = {
    nome: deck.escritorio?.nome?.trim() || 'Escritório',
    corPrimaria: deck.escritorio?.corPrimaria || 'var(--accent)',
    logoDataUrl: deck.escritorio?.logoDataUrl,
    email: deck.escritorio?.email,
    telefone: deck.escritorio?.telefone,
    website: deck.escritorio?.website,
    localidade: deck.escritorio?.localidade,
  };
  const template = resolveTemplateId(deck.template, deck.tema);
  const expira = toMillis(deck.expiresAt);
  const expiraTxt = expira ? new Date(expira).toLocaleDateString('pt-PT') : null;

  return (
    <div className="deck-public-root min-h-screen bg-[#E5E2DC]">
      <DeckPrintStyles />

      <header className="no-print sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-[#E2E8F0]">
        <div className="max-w-[1120px] mx-auto px-4 py-2.5 flex items-center gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-[800] text-[#0F172A] truncate">{deck.titulo}</div>
            <div className="text-[11px] font-[600] text-[#64748B] truncate">{brand.nome}{expiraTxt ? ` · válida até ${expiraTxt}` : ''}</div>
          </div>
          <button
            onClick={() => window.print()}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[12px] font-[700] text-[#334155] hover:border-[var(--accent)] shrink-0"
          >
            <Printer className="w-4 h-4" /> PDF
          </button>
        </div>
      </header>

      {/* no-print: em impressão só existe o #deck-print-root; sem isto a lista
          escondida (visibility:hidden) continuava a ocupar páginas em branco. */}
      <main className="no-print max-w-[1120px] mx-auto px-3 md:px-6 py-4 md:py-6">
        <DeckCards
          cards={deck.cards}
          tema={deck.tema}
          brand={brand}
          template={template}
          clienteNome={deck.clienteNome}
          className="gap-6"
        />
      </main>

      <footer className="no-print text-center pb-8 text-[11px] font-[600] text-[#64748B]">
        {brand.nome}{expiraTxt ? ` · link válido até ${expiraTxt}` : ''}
      </footer>

      {/* Impressão: um slide por página (16:9), com o mesmo template */}
      <DeckPrintRoot
        cards={deck.cards}
        tema={deck.tema}
        brand={brand}
        template={template}
        clienteNome={deck.clienteNome}
      />
    </div>
  );
}

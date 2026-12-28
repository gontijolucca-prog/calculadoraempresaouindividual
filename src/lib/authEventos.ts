/**
 * Eventos de autenticação (`auth_events`: login/registo).
 *
 * O backend de dados é escolhido pelo interruptor do gabinete ativo (ou global
 * `*` quando ainda não há gabinete, ex.: primeiro login). Em D1 o evento segue
 * por `POST /api/eventos-auth` e esta função devolve `true` (o chamador não
 * toca no Firestore); no caminho Firestore devolve `false` e o chamador mantém
 * o `addDoc` habitual. Falhas nunca bloqueiam o login.
 */
import { enviarEventoAuthApi, lerBackend } from './dataClient';
import { getActiveGabineteId } from './gabinetes';

export interface UtilizadorEventoAuth {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
}

export async function registarEventoAuthD1(
  user: UtilizadorEventoAuth,
  type: 'signup' | 'login',
): Promise<boolean> {
  try {
    if (!user?.uid) return false;
    let gid: string | null = null;
    try {
      const ativo = getActiveGabineteId();
      if (ativo && ativo !== 'shared') gid = ativo;
    } catch {
      gid = null;
    }
    const backend = await lerBackend(gid);
    if (backend !== 'd1') return false;
    try {
      await enviarEventoAuthApi({
        type,
        at: Date.now(),
        verified: !!user.emailVerified,
        app: 'estudo360',
      });
    } catch {
      /* fire-and-forget: falha no registo nunca bloqueia o login */
    }
    return true;
  } catch {
    return false;
  }
}

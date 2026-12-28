/**
 * Tradução de erros de autenticação para texto visível no AuthView.
 *
 * Aceita tanto o `code` do Firebase (`auth/invalid-credential`) como o
 * `codigo` de negócio devolvido pela API de acessos (`credenciais_invalidas`,
 * `demasiadas_tentativas`, ...). O `EquipaAcessoError` expõe o código em
 * `.codigo`, não em `.code` — daí a necessidade de aceitar ambos.
 */
export function mapAuthError(code: string): string {
  const c = code || '';
  if (c.includes('credenciais_invalidas')) return 'Email ou password incorretos.';
  if (c.includes('demasiadas_tentativas')) return 'Demasiadas tentativas. Aguarde um minuto e tente novamente.';
  if (c.includes('credenciais_ambiguas')) return 'Este email tem mais de um acesso com a mesma password. Peça ao gabinete para repor a password.';
  if (c.includes('servico_acessos_indisponivel')) return 'O serviço de acessos está temporariamente indisponível. Tente novamente.';
  if (c.includes('auth/configuration-not-found')) return 'Email e password ainda não estão ativos neste projeto — ative em Firebase Console > Authentication > Email/Password.';
  if (c.includes('auth/invalid-email')) return 'Email inválido.';
  if (c.includes('auth/user-not-found') || c.includes('auth/wrong-password') || c.includes('auth/invalid-credential')) return 'Email ou password incorretos.';
  if (c.includes('auth/email-already-in-use')) return 'Já existe conta com este email. Tente entrar.';
  if (c.includes('auth/weak-password')) return 'Password fraca — utilize pelo menos 8 caracteres.';
  if (c.includes('auth/too-many-requests')) return 'Demasiadas tentativas. Aguarde um pouco e tente novamente.';
  if (c.includes('auth/popup-closed-by-user')) return 'Janela fechada antes de concluir.';
  if (c.includes('auth/network-request-failed')) return 'Falha de rede. Verifique a ligação.';
  return 'Ocorreu um erro. Tente novamente.';
}

/** Extrai o identificador de erro certo de um erro do Firebase ou do EquipaAcessoError. */
export function authErrorKey(err: unknown): string {
  const e = (err || {}) as { codigo?: unknown; code?: unknown; message?: unknown };
  if (typeof e.codigo === 'string' && e.codigo) return e.codigo;
  if (typeof e.code === 'string' && e.code) return e.code;
  if (typeof e.message === 'string') return e.message;
  return '';
}

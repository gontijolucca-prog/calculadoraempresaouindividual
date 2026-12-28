/**
 * /api/acesso-gabinete — autorização para a VPS `estudo360-docs` (e relay).
 *
 *   GET /api/acesso-gabinete?gabinete=<gid>
 *     Authorization: Bearer <idToken>
 *     → 200 { ok:true, papel, permissoes:[...] }   (membro/dono do gabinete)
 *     → 401 { erro:'nao_autenticado' }             (sem token / token inválido)
 *     → 403 { erro:'sem_permissao' }               (não-membro, conta técnica
 *                                                    revogada ou de outro gabinete)
 *     → 400/429/503/500 JSON { erro }
 *
 * A VPS deve negar (fail-closed) em qualquer resposta diferente de 200.
 * Rate limit: 300/min por uid e por IP (best-effort por isolate).
 */
import { autenticarBearer } from '../_idToken';
import { gabIsUser, papelDoMembro, permissoesDoCargo } from '../_acessoD1';
import {
  type PagesFunction, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, ipDoPedido, criarLimitador,
  contaTecnicaAutorizada, contaTecnicaPodeGabinete, metaParaAcesso, idGabineteValido,
} from '../_apiF3';
import { dbDados } from '../_d1';

const METODOS = 'GET, OPTIONS';
const PERMITIDOS = ['GET', 'OPTIONS'];
const rate = criarLimitador();

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  const ip = ipDoPedido(request);
  if (!rate.permitido(`ip:${ip}`, 300) || !rate.permitido(`uid:${user.uid}`, 300)) {
    return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  }
  const url = new URL(request.url);
  const gidRaw = url.searchParams.get('gabinete') ?? url.searchParams.get('gabineteId');
  const gid = typeof gidRaw === 'string' ? gidRaw.trim() : '';
  if (!idGabineteValido(gid)) return respostaErro('validacao', 400, origin, METODOS);
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    if (!contaTecnicaPodeGabinete(user, gid)) return respostaErro('sem_permissao', 403, origin, METODOS);
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) return respostaErro('sem_permissao', 403, origin, METODOS);
    const papel = papelDoMembro(meta, user.uid);
    if (!papel) return respostaErro('sem_permissao', 403, origin, METODOS);
    const permissoes = [...permissoesDoCargo(meta, papel)];
    return respostaJson({ ok: true, papel, permissoes }, 200, origin, METODOS);
  } catch {
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};

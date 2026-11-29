// Comunicação com o seu script do Google, buscas e sincronização.
import * as banco from './banco.js';
import { mesclar, mesmaObra, traduzirGeneros } from './modelo.js';

const { config } = banco;
export const temScript = () => Boolean(config.ler('url') && config.ler('chave'));

// Troca as mensagens técnicas de falha de conexão por uma explicação.
async function pedir(url, opcoes, quem) {
  try {
    return await fetch(url, opcoes);
  } catch {
    throw new Error(`Sem conexão com ${quem}. Verifique a internet e tente de novo.`);
  }
}

export async function chamarScript(acao, dados = {}, destino) {
  const url = destino?.url ?? config.ler('url');
  const chave = destino?.chave ?? config.ler('chave');
  // "text/plain" evita a verificação prévia do navegador, que o Apps Script não responde.
  const resposta = await pedir(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...dados, acao, chave }),
    signal: AbortSignal.timeout(60000),
  }, 'o seu script do Google');
  if (!resposta.ok) throw new Error(`O script respondeu com erro ${resposta.status}.`);
  let corpo;
  try { corpo = await resposta.json(); } catch {
    throw new Error('Resposta inesperada. Confira o link e se o acesso da implantação está como "Qualquer pessoa".');
  }
  if (!corpo.ok) throw new Error(corpo.erro || 'O script recusou o pedido.');
  return corpo;
}

// ---------- AniList (consultado direto pelo app) ----------

async function anilist(query, variables) {
  const resposta = await pedir('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20000),
  }, 'o AniList');
  if (!resposta.ok) throw new Error(`O AniList respondeu com erro ${resposta.status}.`);
  return (await resposta.json()).data;
}

function textoSemHtml(html) {
  const comQuebras = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  const doc = new DOMParser().parseFromString(comQuebras, 'text/html');
  return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

const SITUACAO_ANILIST = { FINISHED: 'Completo', RELEASING: 'Em lançamento', HIATUS: 'Em hiato', CANCELLED: 'Cancelado', NOT_YET_RELEASED: 'Não lançado' };

async function buscarAnilist(termo) {
  const dados = await anilist(`query ($termo: String) { Page(perPage: 15) {
    media(search: $termo, type: MANGA, isAdult: false) {
      id siteUrl format countryOfOrigin status chapters genres description
      startDate { year } title { romaji english } coverImage { large }
    } } }`, { termo });
  return dados.Page.media.map((m) => ({
    fonte: 'AniList',
    anilistId: String(m.id),
    muId: '',
    mdId: '',
    titulo: m.title.english || m.title.romaji,
    tipo: m.format === 'NOVEL' ? 'novel' : m.countryOfOrigin === 'KR' ? 'manhwa' : m.countryOfOrigin === 'CN' ? 'manhua' : 'manga',
    ano: m.startDate?.year || '',
    capa: m.coverImage?.large || '',
    sinopse: textoSemHtml(m.description),
    generos: traduzirGeneros(m.genres),
    link: m.siteUrl,
    ultimoAuto: m.chapters || null,
    publicacao: SITUACAO_ANILIST[m.status] || '',
  }));
}

// ---------- Busca ----------

async function anilistPorIds(ids) {
  if (!ids.length) return [];
  const dados = await anilist(`query ($ids: [Int]) { Page(perPage: 50) {
    media(id_in: $ids, type: MANGA) { id chapters status coverImage { large } } } }`, { ids: ids.map(Number) });
  return dados.Page.media;
}

// Com o script configurado, junta o MangaDex (títulos em português) ao AniList (novels).
export async function buscar(termo) {
  let doMangadex = [];
  let traduzido = '';
  let falha = '';
  if (temScript()) {
    try {
      const resposta = await chamarScript('buscar', { termo });
      if (!resposta.versao) throw new Error('o script do Google está numa versão antiga');
      traduzido = resposta.termoTraduzido;
      doMangadex = resposta.resultados.map((r) => ({ ...r, fonte: 'MangaDex', generos: traduzirGeneros(r.generos) }));
    } catch (e) {
      falha = e.message;
    }
  }

  let doAnilist = [];
  try {
    doAnilist = await buscarAnilist(termo);
    if (!doAnilist.length && traduzido && traduzido.toLowerCase() !== termo.toLowerCase()) {
      doAnilist = await buscarAnilist(traduzido);
    }
    // Capas das obras do MangaDex que também estão no AniList.
    const capas = await anilistPorIds(doMangadex.map((r) => r.anilistId).filter(Boolean));
    for (const r of doMangadex) {
      r.capa = capas.find((m) => String(m.id) === r.anilistId)?.coverImage?.large || '';
    }
  } catch (e) {
    if (!doMangadex.length) throw falha ? new Error(`${falha}. ${e.message}`) : e;
  }

  const repetidos = new Set(doMangadex.map((r) => r.anilistId).filter(Boolean));
  return { resultados: [...doMangadex, ...doAnilist.filter((r) => !repetidos.has(r.anilistId))], falha };
}

export const traduzir = async (texto) => (await chamarScript('traduzir', { texto })).texto;

// Completa um resultado escolhido: sinopse em português, capa e último capítulo.
export async function detalhar(resultado) {
  if (!temScript()) return resultado;
  if (!resultado.mdId) {
    if (!resultado.sinopse) return resultado;
    return { ...resultado, sinopse: await traduzir(resultado.sinopse) };
  }
  const { obra } = await chamarScript('detalhes', { mdId: resultado.mdId, precisaCapa: !resultado.capa });
  // O AniList costuma ter o total das obras concluídas que o MangaDex não tem completas.
  let doAnilist = 0;
  try {
    const [m] = await anilistPorIds([obra.anilistId].filter(Boolean));
    doAnilist = m?.chapters || 0;
  } catch { /* fica só com o MangaDex */ }
  return {
    ...resultado,
    ...obra,
    capa: resultado.capa || obra.capa,
    generos: traduzirGeneros(obra.generos),
    ultimoAuto: Math.max(obra.ultimoAuto || 0, doAnilist) || null,
  };
}

// ---------- Último capítulo ----------

const INTERVALO = 12 * 60 * 60 * 1000;

function aplicarVerificacao(registro, dados) {
  return banco.alterar(registro.id, (r) => {
    // Ignora a resposta se o vínculo mudou enquanto a busca acontecia.
    if (!r || !mesmaObra(r, registro)) return null;
    return {
      ...r,
      // Fica o maior número: as fontes não têm os mesmos capítulos.
      ultimoAuto: Math.max(r.ultimoAuto || 0, dados.ultimoAuto || 0) || null,
      publicacao: dados.publicacao || r.publicacao,
      verificadoEm: Date.now(),
      sujo: true,
    };
  });
}

// Devolve quantos registros foram consultados.
export async function atualizarCapitulos({ forcar = false, ids = null, progresso = () => {} } = {}) {
  const limite = Date.now() - INTERVALO;
  const alvos = (await banco.todos()).filter((r) =>
    !r.excluido
    && (ids ? ids.includes(r.id) : r.status !== 'abandonado')
    && (forcar || r.verificadoEm < limite));
  const viaMangadex = temScript() ? alvos.filter((r) => r.mdId) : [];
  const viaAnilist = alvos.filter((r) => r.anilistId);
  const verificados = new Set();
  let falhas = 0;

  for (let i = 0; i < viaMangadex.length; i += 8) {
    const lote = viaMangadex.slice(i, i + 8);
    progresso(i, viaMangadex.length);
    const { obras, erros } = await chamarScript('verificar', { ids: lote.map((r) => r.mdId) });
    for (const r of lote) {
      if (obras[r.mdId]) { await aplicarVerificacao(r, obras[r.mdId]); verificados.add(r.id); }
    }
    falhas += erros?.length || 0;
  }

  for (let i = 0; i < viaAnilist.length; i += 50) {
    const lote = viaAnilist.slice(i, i + 50);
    const lista = await anilistPorIds(lote.map((r) => r.anilistId));
    for (const r of lote) {
      const m = lista.find((x) => String(x.id) === r.anilistId);
      if (!m) continue;
      // A situação informada pelo MangaDex, quando existe, tem prioridade.
      await aplicarVerificacao(r, { ultimoAuto: m.chapters, publicacao: r.mdId ? '' : SITUACAO_ANILIST[m.status] });
      verificados.add(r.id);
    }
  }
  return { feitos: verificados.size, falhas };
}

// ---------- Sincronização com a planilha ----------

const marca = (r) => `${r.atualizadoEm}:${r.verificadoEm}`;
let emAndamento = null;

async function executarSincronizacao() {
  const destino = config.ler('url');
  const pendentes = (await banco.todos()).filter((r) => r.sujo);
  let recebidos = 0;
  // Envia em lotes; a primeira volta acontece mesmo sem nada pendente, para receber novidades.
  for (let i = 0; i === 0 || i < pendentes.length; i += 40) {
    const lote = pendentes.slice(i, i + 40);
    const enviados = new Map(lote.map((r) => [r.id, marca(r)]));
    const resposta = await chamarScript('sincronizar', {
      desde: Number(config.ler('cursor', '0')),
      registros: lote.map(({ sujo, ...r }) => r),
    });
    if (config.ler('url') !== destino) return recebidos;
    for (const remoto of resposta.registros) {
      await banco.alterar(remoto.id, (local) => {
        const mudouDepois = local?.sujo && enviados.get(remoto.id) !== marca(local);
        if (mudouDepois) return { ...mesclar(remoto, local), sujo: true };
        if (!local || marca(local) !== marca(remoto)) recebidos++;
        // Um script antigo não conhece "mdId"; preserva o do aparelho.
        return { ...remoto, mdId: remoto.mdId ?? local?.mdId ?? '', sujo: false };
      });
    }
    config.gravar('cursor', String(resposta.cursor));
  }
  config.gravar('sincronizadoEm', String(Date.now()));
  return recebidos;
}

// Nunca roda duas sincronizações ao mesmo tempo.
export function sincronizar() {
  if (!temScript()) return Promise.resolve(0);
  emAndamento ||= executarSincronizacao().finally(() => { emAndamento = null; });
  return emAndamento;
}

// Ao trocar de planilha, tudo o que está no aparelho é enviado de novo.
export async function trocarDestino(url, chave) {
  const mudouPlanilha = url !== config.ler('url');
  if (mudouPlanilha) await emAndamento?.catch(() => {});
  config.gravar('url', url);
  config.gravar('chave', chave);
  if (mudouPlanilha) {
    config.gravar('cursor', '0');
    config.gravar('sincronizadoEm', '');
    for (const r of await banco.todos()) await banco.alterar(r.id, (x) => ({ ...x, sujo: true }));
  }
}

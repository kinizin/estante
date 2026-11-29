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

export const traduzir = async (texto) => (await chamarScript('traduzir', { texto })).texto;

// Alterna as duas listas, para o melhor resultado de cada uma aparecer no topo.
function intercalar(a, b) {
  const vistos = new Set();
  const saida = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const r of [a[i], b[i]]) {
      if (r && !vistos.has(r.anilistId)) { vistos.add(r.anilistId); saida.push(r); }
    }
  }
  return saida;
}

// Procura no AniList pelo que foi digitado e pela tradução para o inglês.
export async function buscar(termo) {
  let traduzido = '';
  let falha = '';
  if (temScript()) {
    try {
      const resposta = await chamarScript('buscar', { termo });
      if (!(resposta.versao >= 3)) throw new Error('o script do Google está numa versão antiga');
      traduzido = resposta.termoTraduzido;
    } catch (e) {
      falha = e.message;
    }
  }
  const outro = traduzido && traduzido.toLowerCase() !== termo.toLowerCase() ? traduzido : '';
  const [original, emIngles] = await Promise.all([buscarAnilist(termo), outro ? buscarAnilist(outro) : []]);
  return { resultados: intercalar(original, emIngles), traduzido: outro, falha };
}

// Completa um resultado escolhido com a sinopse em português.
export async function detalhar(resultado) {
  if (!temScript() || !resultado.sinopse) return resultado;
  return { ...resultado, sinopse: await traduzir(resultado.sinopse) };
}

// ---------- Último capítulo ----------

const INTERVALO = 12 * 60 * 60 * 1000;

function aplicarVerificacao(registro, dados) {
  return banco.alterar(registro.id, (r) => {
    // Ignora a resposta se o vínculo mudou enquanto a busca acontecia.
    if (!r || !mesmaObra(r, registro)) return null;
    return {
      ...r,
      // Fica o maior número: o atualizador do computador pode ter um mais recente.
      ultimoAuto: Math.max(r.ultimoAuto || 0, dados.ultimoAuto || 0) || null,
      publicacao: r.muId ? r.publicacao : dados.publicacao || r.publicacao,
      verificadoEm: Date.now(),
      sujo: true,
    };
  });
}

// O app consulta o AniList; o MangaUpdates é consultado pelo atualizador do computador.
// Devolve quantos registros foram consultados.
export async function atualizarCapitulos({ forcar = false, ids = null } = {}) {
  const limite = Date.now() - INTERVALO;
  const alvos = (await banco.todos()).filter((r) =>
    !r.excluido
    && r.anilistId
    && (ids ? ids.includes(r.id) : r.status !== 'abandonado')
    && (forcar || r.verificadoEm < limite));
  let feitos = 0;
  for (let i = 0; i < alvos.length; i += 50) {
    const lote = alvos.slice(i, i + 50);
    const dados = await anilist(`query ($ids: [Int]) { Page(perPage: 50) {
      media(id_in: $ids, type: MANGA) { id chapters status } } }`, { ids: lote.map((r) => Number(r.anilistId)) });
    for (const r of lote) {
      const m = dados.Page.media.find((x) => String(x.id) === r.anilistId);
      if (!m) continue;
      await aplicarVerificacao(r, { ultimoAuto: m.chapters, publicacao: SITUACAO_ANILIST[m.status] });
      feitos++;
    }
  }
  return { feitos };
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

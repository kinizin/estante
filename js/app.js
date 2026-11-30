import * as banco from './banco.js';
import * as rede from './rede.js';
import {
  TIPOS, SITUACOES, novoRegistro, ultimoCapitulo, capitulosNovos, progresso, lerNumero,
} from './modelo.js';
import { icone } from './icones.js';

const { config } = banco;
const tela = document.getElementById('tela');
const filtros = { texto: '', status: '', tipo: '', ordem: 'novos' };
const filtroDoPainel = { texto: '' };
let focarBusca = false;

// ---------- Ajudantes de tela ----------

// Cria elementos sem usar innerHTML: textos vindos da internet nunca viram código.
function h(nome, props = {}, ...filhos) {
  const el = document.createElement(nome);
  for (const [chave, valor] of Object.entries(props)) {
    if (valor === undefined || valor === null || valor === false) continue;
    if (chave.startsWith('on')) el.addEventListener(chave.slice(2), valor);
    else if (chave in el && chave !== 'list') el[chave] = valor;
    else el.setAttribute(chave, valor);
  }
  el.append(...filhos.flat().filter((f) => f !== null && f !== undefined && f !== false));
  return el;
}

let relogioAviso;
function avisar(mensagem) {
  const aviso = document.getElementById('aviso');
  aviso.textContent = mensagem;
  aviso.hidden = false;
  clearTimeout(relogioAviso);
  relogioAviso = setTimeout(() => { aviso.hidden = true; }, 6000);
}

const estado = (texto) => { document.getElementById('estado').textContent = texto; };
const quando = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');
const enderecoSeguro = (url) => /^https?:\/\//i.test(url || '');

function imagemDaCapa(r, props = {}) {
  if (!enderecoSeguro(r.capa) && !r.capa?.startsWith('data:image/')) return null;
  return h('img', {
    src: r.capa, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer',
    onerror: (e) => e.target.remove(), ...props,
  });
}

function capa(r, selo) {
  const caixa = h('div', { className: 'capa' }, h('span', {}, r.titulo || 'Sem capa'), imagemDaCapa(r));
  if (selo) caixa.append(h('b', { className: 'selo' }, selo));
  return caixa;
}

function trilho(r) {
  const barra = h('i');
  barra.style.width = `${progresso(r) ?? 0}%`;
  return h('span', { className: 'trilho' }, barra);
}

const opcoes = (mapa, escolhido) =>
  Object.entries(mapa).map(([valor, rotulo]) => h('option', { value: valor, selected: valor === escolhido }, rotulo));

// ---------- Sincronização em segundo plano ----------

let relogioSync;
async function sincronizarAgora({ silencioso = true } = {}) {
  if (!rede.temScript()) return;
  if (!navigator.onLine) { estado('Sem internet'); return; }
  estado('Sincronizando…');
  try {
    const recebidos = await rede.sincronizar();
    estado('Sincronizado');
    if (recebidos) { atualizarMenu(); redesenhar(); }
  } catch (e) {
    estado('Falha ao sincronizar');
    if (!silencioso) avisar(e.message);
  }
}
function agendarSync() {
  if (!rede.temScript()) return;
  estado('Alterações a enviar');
  clearTimeout(relogioSync);
  relogioSync = setTimeout(sincronizarAgora, 2500);
}

// Não troca a tela enquanto você está digitando nela.
function redesenhar() {
  const ativo = document.activeElement;
  const digitando = tela.contains(ativo) && ativo.matches('input, textarea, select');
  const buscando = location.hash.startsWith('#/adicionar') || location.hash.startsWith('#/ajustes') || location.hash.startsWith('#/vincular');
  if (!digitando && !buscando) desenhar();
}

async function gravar(id, mudancas) {
  await banco.editar(id, mudancas);
  agendarSync();
  await atualizarMenu();
}

const ativos = async () => (await banco.todos()).filter((r) => !r.excluido);

// ---------- Peças das listas ----------

const combina = (r, texto) => {
  const termo = texto.trim().toLowerCase();
  return !termo || `${r.titulo} ${r.generos.join(' ')}`.toLowerCase().includes(termo);
};
const comNovidadesPrimeiro = (a, b) => (capitulosNovos(b) > 0) - (capitulosNovos(a) > 0) || b.atualizadoEm - a.atualizadoEm;

// Marca o próximo capítulo e atualiza o registro que está na tela.
async function marcarProximo(r) {
  const salvo = await banco.alterar(r.id, (x) => ({ ...x, atual: Math.floor(x.atual) + 1, atualizadoEm: Date.now(), sujo: true }));
  Object.assign(r, salvo);
  agendarSync();
}

function botaoMarcar(r, depois) {
  return h('button', {
    type: 'button',
    className: 'marcar',
    title: `Marcar capítulo ${Math.floor(r.atual) + 1}`,
    'aria-label': `Marcar capítulo ${Math.floor(r.atual) + 1} de ${r.titulo} como lido`,
    onclick: async (e) => {
      e.currentTarget.disabled = true;
      await marcarProximo(r);
      depois();
    },
  }, icone('check'));
}

function cartaoProximo(r, depois) {
  const ultimo = ultimoCapitulo(r);
  const novos = capitulosNovos(r);
  const emDia = ultimo !== null && !novos;
  return h('div', { className: 'proximo', 'data-id': r.id },
    h('a', { className: 'proximo-obra', href: `#/obra/${r.id}` },
      capa(r),
      h('span', { className: 'proximo-texto' },
        h('strong', {}, r.titulo),
        h('small', {}, TIPOS[r.tipo] || r.tipo),
        h('em', {}, emDia ? 'Em dia' : `Próximo: cap. ${Math.floor(r.atual) + 1}`),
        trilho(r),
        h('small', {}, ultimo === null ? `Cap. ${r.atual} · último desconhecido`
          : novos ? `${r.atual} de ${ultimo} · faltam ${novos}` : `${r.atual} de ${ultimo}`))),
    botaoMarcar(r, depois));
}

function poster(r, { selo = false, depois } = {}) {
  const novos = capitulosNovos(r);
  return h('div', { className: 'item', 'data-id': r.id },
    h('a', { className: 'cartao', href: `#/obra/${r.id}`, title: r.titulo },
      capa(r, selo && novos ? `+${novos}` : ''),
      trilho(r),
      h('strong', {}, r.titulo),
      selo && h('small', {}, `Cap. ${r.atual} de ${ultimoCapitulo(r) ?? '?'}`)),
    depois && r.status === 'lendo' && h('div', { className: 'sobre-capa' }, botaoMarcar(r, depois)));
}

// Depois de redesenhar um item, devolve o foco ao botão dele (uso pelo teclado).
const focarMarcar = (caixa, id) => caixa.querySelector(`[data-id="${CSS.escape(id)}"] .marcar`)?.focus({ preventScroll: true });

function botaoAtualizar() {
  const botao = h('button', {
    className: 'ligacao',
    onclick: async () => {
      botao.disabled = true;
      try {
        await rede.sincronizar();
        estado('Buscando capítulos…');
        const { feitos } = await rede.atualizarCapitulos({ forcar: true });
        estado('');
        await sincronizarAgora();
        avisar(feitos
          ? `${feitos} obra(s) verificada(s).`
          : 'Nenhuma obra com busca automática para verificar.');
        desenhar();
      } catch (e) {
        estado('');
        avisar(e.message);
        botao.disabled = false;
      }
    },
  }, 'Atualizar capítulos');
  return botao;
}

const estanteVazia = () => h('div', { className: 'vazio' },
  h('p', {}, 'Sua estante está vazia.'),
  h('a', { className: 'botao principal', href: '#/adicionar' }, 'Adicionar a primeira obra'));

// ---------- Painel ----------

async function telaPainel() {
  const registros = await ativos();
  // A ordem é definida ao abrir, para os cartões não trocarem de lugar enquanto você marca.
  const lendo = registros.filter((r) => r.status === 'lendo').sort(comNovidadesPrimeiro);
  const recentes = [...registros].sort((a, b) => b.atualizadoEm - a.atualizadoEm);

  const numeros = h('div', { className: 'numeros' });
  const proximos = h('div', { className: 'proximos' });
  const estante = h('div', { className: 'grade' });
  const semProximos = h('p', { className: 'vazio' });
  const verLendo = h('a', { className: 'ligacao', href: '#/estante/lendo' });
  const parteEstante = h('div', { className: 'secao' }, h('h2', {}, 'Sua estante'), h('a', { className: 'ligacao', href: '#/estante' }, 'Ver todas'));

  function pintar() {
    const soma = (lista, f) => Math.floor(lista.reduce((s, r) => s + f(r), 0)).toLocaleString('pt-BR');
    numeros.replaceChildren(...[
      [registros.length.toLocaleString('pt-BR'), 'obras na estante', 'total'],
      [lendo.length.toLocaleString('pt-BR'), 'em leitura'],
      [soma(lendo, capitulosNovos), 'capítulos para ler'],
      [soma(registros, (r) => r.atual || 0), 'capítulos lidos'],
    ].map(([valor, rotulo, classe = '']) => h('div', { className: `numero ${classe}` }, h('strong', {}, valor), h('span', {}, rotulo))));

    const achados = lendo.filter((r) => combina(r, filtroDoPainel.texto));
    const limite = filtroDoPainel.texto.trim() ? achados.length : 12;
    proximos.replaceChildren(...achados.slice(0, limite).map((r) => cartaoProximo(r, () => { pintar(); focarMarcar(proximos, r.id); })));
    semProximos.hidden = achados.length > 0;
    semProximos.textContent = lendo.length ? 'Nenhuma obra em leitura com esse filtro.' : 'Nenhuma obra em leitura. Mude a situação de uma obra para "Lendo".';
    verLendo.hidden = achados.length <= limite;
    verLendo.textContent = `Ver todas as ${achados.length} em leitura`;

    const naEstante = recentes.filter((r) => combina(r, filtroDoPainel.texto)).slice(0, 16);
    estante.replaceChildren(...naEstante.map((r) => poster(r)));
    parteEstante.hidden = !naEstante.length;
  }

  const filtro = h('input', {
    type: 'search', placeholder: 'Filtrar por título ou gênero', value: filtroDoPainel.texto,
    'aria-label': 'Filtrar por título ou gênero',
    oninput: (e) => { filtroDoPainel.texto = e.target.value; pintar(); },
  });
  // No celular o filtro do painel não aparece; a lupa leva à busca da estante.
  if (!matchMedia('(min-width: 641px)').matches) filtroDoPainel.texto = '';

  const topo = h('div', { className: 'cabecalho do-painel' }, h('h1', {}, 'Painel'), registros.length > 0 && filtro);
  if (!registros.length) return [topo, estanteVazia()];

  pintar();
  return [
    topo,
    numeros,
    h('div', { className: 'secao' }, h('h2', {}, 'Próximos capítulos'), botaoAtualizar()),
    proximos,
    semProximos,
    verLendo,
    parteEstante,
    estante,
  ];
}

// ---------- Estante ----------

async function telaEstante(status) {
  filtros.status = Object.hasOwn(SITUACOES, status || '') ? status : '';
  const registros = await ativos();
  const grade = h('div', { className: 'grade' });
  const vazio = h('p', { className: 'vazio' });
  let ordem = [];

  function ordenar() {
    ordem = [...registros].sort({
      novos: comNovidadesPrimeiro,
      recentes: (a, b) => b.atualizadoEm - a.atualizadoEm,
      titulo: (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'),
    }[filtros.ordem]);
  }

  function preencher() {
    const lista = ordem.filter((r) => (!filtros.status || r.status === filtros.status)
      && (!filtros.tipo || r.tipo === filtros.tipo)
      && combina(r, filtros.texto));
    grade.replaceChildren(...lista.map((r) => poster(r, {
      selo: true,
      depois: () => { preencher(); focarMarcar(grade, r.id); },
    })));
    vazio.hidden = lista.length > 0;
    vazio.textContent = 'Nada encontrado com esses filtros.';
  }

  const campo = h('input', {
    type: 'search', id: 'busca-estante', placeholder: 'Filtrar por título ou gênero', value: filtros.texto,
    'aria-label': 'Filtrar por título ou gênero',
    oninput: (e) => { filtros.texto = e.target.value; preencher(); },
  });
  const chips = h('div', { className: 'chips' },
    Object.entries({ '': 'Todos', ...SITUACOES }).map(([valor, rotulo]) => h('button', {
      'aria-pressed': String(filtros.status === valor),
      onclick: (e) => {
        filtros.status = valor;
        for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        // Troca o endereço sem redesenhar a tela.
        history.replaceState(null, '', valor ? `#/estante/${valor}` : '#/estante');
        atualizarMenu();
        preencher();
      },
    }, rotulo)));

  const topo = h('div', { className: 'cabecalho' }, h('h1', {}, 'Estante'), registros.length > 0 && botaoAtualizar());
  if (!registros.length) return [topo, estanteVazia()];

  ordenar();
  preencher();
  return [
    topo,
    h('div', { className: 'barra' },
      campo,
      h('select', { 'aria-label': 'Tipo', onchange: (e) => { filtros.tipo = e.target.value; preencher(); } },
        opcoes({ '': 'Todos os tipos', ...TIPOS }, filtros.tipo)),
      h('select', { 'aria-label': 'Ordem', onchange: (e) => { filtros.ordem = e.target.value; ordenar(); preencher(); } },
        opcoes({ novos: 'Com novidades primeiro', recentes: 'Alterados recentemente', titulo: 'Título (A–Z)' }, filtros.ordem))),
    chips,
    grade,
    vazio,
  ];
}

// ---------- Adicionar e vincular ----------

const CAMPOS_DA_BUSCA = ['titulo', 'tipo', 'capa', 'sinopse', 'generos', 'link', 'muId', 'anilistId', 'mdId', 'ultimoAuto', 'publicacao'];
const dadosDaBusca = (obra) => Object.fromEntries(CAMPOS_DA_BUSCA.map((c) => [c, obra[c] ?? (c === 'ultimoAuto' ? null : '')]));

// Com "alvo", em vez de criar um registro, liga o que já existe à obra escolhida.
async function telaBusca(alvo) {
  const lista = h('div', { className: 'resultados' });
  const campo = h('input', { type: 'search', placeholder: 'Nome do mangá, manhwa ou novel', value: alvo?.titulo || '', required: true, 'aria-label': 'Nome da obra' });

  async function escolher(resultado, botao) {
    botao.disabled = true;
    botao.textContent = 'Carregando…';
    try {
      let obra = resultado;
      try {
        obra = await rede.detalhar(resultado);
      } catch (e) {
        avisar(`Salvo com a sinopse sem tradução: ${e.message}`);
      }
      const dados = dadosDaBusca(obra);
      const agora = Date.now();
      let id = alvo?.id;
      if (alvo) {
        // Mantém o título e a capa que você já tinha.
        await gravar(id, { ...dados, titulo: alvo.titulo, capa: alvo.capa || dados.capa, verificadoEm: agora });
      } else {
        const registro = novoRegistro({ ...dados, verificadoEm: agora, sujo: true });
        id = registro.id;
        await banco.salvar(registro);
        agendarSync();
      }
      location.replace(`#/obra/${id}`);
    } catch (e) {
      avisar(e.message);
      botao.disabled = false;
      botao.textContent = alvo ? 'Vincular' : 'Adicionar';
    }
  }

  const formulario = h('form', {
    className: 'barra',
    onsubmit: async (e) => {
      e.preventDefault();
      const termo = campo.value.trim();
      if (!termo) return;
      campo.blur();
      lista.replaceChildren(h('p', { className: 'suave' }, 'Buscando…'));
      try {
        const { resultados, traduzido, falha } = await rede.buscar(termo);
        const existentes = (await banco.todos()).filter((r) => !r.excluido);
        lista.replaceChildren(
          falha ? h('p', { className: 'suave' }, `Não foi possível traduzir a busca (${falha}).`) : '',
          traduzido ? h('p', { className: 'suave' }, `Procurado também como "${traduzido}".`) : '',
          ...resultados.map((r) => {
            const ja = !alvo && existentes.some((x) => r.anilistId && x.anilistId === r.anilistId);
            return h('div', { className: 'resultado painel' },
              capa(r),
              h('div', {},
                h('strong', {}, r.titulo),
                h('div', { className: 'suave' }, [TIPOS[r.tipo], r.ano, r.fonte].filter(Boolean).join(' · '))),
              h('button', { disabled: ja, onclick: (ev) => escolher(r, ev.currentTarget) }, ja ? 'Na estante' : alvo ? 'Vincular' : 'Adicionar'));
          }),
        );
        if (!resultados.length) lista.append(h('p', { className: 'suave' }, 'Nenhum resultado. Tente o nome em inglês ou o original.'));
      } catch (erro) {
        lista.replaceChildren(h('p', { className: 'suave' }, navigator.onLine ? erro.message : 'Sem internet. Você ainda pode cadastrar manualmente.'));
      }
    },
  }, campo, h('button', { className: 'principal', type: 'submit' }, 'Buscar'));

  return h('div', { className: 'coluna estreita' },
    h('h1', {}, alvo ? 'Vincular busca automática' : 'Adicionar obra'),
    !rede.temScript() && h('p', { className: 'suave' },
      'Sem a planilha configurada, a busca e a sinopse não são traduzidas.'),
    formulario,
    !alvo && h('div', { className: 'linha' }, h('button', {
      onclick: async () => {
        const registro = novoRegistro({ titulo: campo.value.trim() || 'Nova obra', sujo: true });
        await banco.salvar(registro);
        agendarSync();
        location.replace(`#/editar/${registro.id}`);
      },
    }, 'Cadastrar manualmente')),
    lista);
}

// ---------- Detalhes ----------

async function telaObra(r) {
  const campoAtual = h('input', {
    inputMode: 'decimal', value: String(r.atual), 'aria-label': 'Capítulo atual',
    onchange: (e) => {
      const n = lerNumero(e.target.value);
      if (n === null) { e.target.value = String(r.atual); return; }
      mudar({ atual: n });
    },
  });
  const concluido = h('span');
  const restante = h('span');
  const barra = h('div');
  const botaoProximo = h('button', { className: 'principal', onclick: () => mudar({ atual: Math.floor(r.atual) + 1 }) });
  const botaoEmDia = h('button', { onclick: () => mudar({ atual: ultimoCapitulo(r) }) }, 'Marcar como em dia');

  const atualizarProgresso = () => {
    const novos = capitulosNovos(r);
    const feito = progresso(r);
    concluido.replaceChildren(...(feito === null ? ['Último capítulo ainda desconhecido'] : [h('b', {}, `${feito}%`), ' concluído']));
    restante.replaceChildren(...(feito === null ? [] : novos ? ['faltam ', h('b', {}, String(novos))] : ['Você está em dia']));
    barra.replaceChildren(trilho(r));
    botaoProximo.textContent = `Marcar capítulo ${Math.floor(r.atual) + 1}`;
    botaoEmDia.hidden = !novos;
  };
  async function mudar(mudancas) {
    Object.assign(r, mudancas);
    campoAtual.value = String(r.atual);
    atualizarProgresso();
    await gravar(r.id, mudancas);
  }
  atualizarProgresso();

  const fontes = [r.anilistId && 'AniList', r.muId && 'MangaUpdates'].filter(Boolean).join(', ');
  const automatico = Boolean(r.anilistId || r.muId);
  const site = ['AniList', 'MangaUpdates'].find((n) => r.link?.includes(`${n.toLowerCase()}.`));
  const botaoTraduzir = rede.temScript() && r.sinopse && h('button', {
    onclick: async () => {
      botaoTraduzir.disabled = true;
      try {
        await gravar(r.id, { sinopse: await rede.traduzir(r.sinopse) });
        desenhar();
      } catch (e) {
        avisar(e.message === 'Ação desconhecida.' ? 'Atualize o script do Google para traduzir.' : e.message);
        botaoTraduzir.disabled = false;
      }
    },
  }, 'Traduzir sinopse');
  const botaoVerificar = h('button', {
    disabled: !r.anilistId,
    onclick: async () => {
      botaoVerificar.disabled = true;
      try {
        const { feitos } = await rede.atualizarCapitulos({ forcar: true, ids: [r.id] });
        avisar(feitos ? 'Verificação concluída.' : 'Não foi possível verificar esta obra agora.');
        agendarSync();
        desenhar();
      } catch (e) {
        avisar(e.message);
        botaoVerificar.disabled = false;
      }
    },
  }, 'Verificar agora');

  return h('div', { className: 'obra' },
    h('div', { className: 'destaque' },
      imagemDaCapa(r, { className: 'fundo' }),
      capa(r),
      h('div', {},
        h('h1', {}, r.titulo),
        h('span', { className: 'suave' }, TIPOS[r.tipo] || r.tipo),
        r.generos.length > 0 && h('div', { className: 'generos' }, r.generos.map((g) => h('span', {}, g))))),
    h('div', { className: 'colunas' },
      h('div', { className: 'coluna' },
        h('section', { className: 'painel', 'aria-label': 'Seu progresso' },
          h('div', { className: 'entre' }, concluido, restante),
          barra,
          h('div', { className: 'contador' },
            h('button', { 'aria-label': 'Voltar um capítulo', onclick: () => mudar({ atual: Math.max(0, Math.ceil(r.atual) - 1) }) }, '−'),
            campoAtual,
            h('button', { 'aria-label': 'Avançar um capítulo', onclick: () => mudar({ atual: Math.floor(r.atual) + 1 }) }, '+')),
          botaoProximo,
          botaoEmDia),
        h('section', { className: 'painel' },
          h('div', { className: 'entre' }, h('span', {}, 'Último capítulo'), h('b', {}, String(ultimoCapitulo(r) ?? '?'))),
          h('div', { className: 'entre' }, h('span', {}, 'Situação'),
            h('select', { 'aria-label': 'Situação', onchange: (e) => mudar({ status: e.target.value }) }, opcoes(SITUACOES, r.status))),
          h('p', { className: 'suave fontes' }, automatico
            ? `Busca automática: ${r.ultimoAuto ?? 'sem número'} (${fontes}, ${quando(r.verificadoEm)})`
            : 'Esta obra não está ligada à busca automática.'),
          r.publicacao && h('p', { className: 'suave fontes texto' }, `Publicação: ${r.publicacao}`),
          h('label', {}, 'Informar manualmente (vale o maior número)',
            h('input', {
              inputMode: 'decimal', value: r.ultimoManual ?? '', placeholder: 'opcional',
              onchange: async (e) => { await mudar({ ultimoManual: lerNumero(e.target.value) }); desenhar(); },
            })),
          h('div', { className: 'linha' },
            botaoVerificar,
            h('a', { className: 'botao', href: `#/vincular/${r.id}` }, automatico ? 'Trocar vínculo' : 'Vincular')))),
      h('div', { className: 'coluna' },
        h('h2', {}, 'Sinopse'),
        h('p', { className: 'texto' }, r.sinopse || 'Sem sinopse.'),
        h('div', { className: 'linha' },
          botaoTraduzir,
          enderecoSeguro(r.link) && h('a', { className: 'botao', href: r.link, target: '_blank', rel: 'noopener noreferrer' },
            site ? `Ver no ${site}` : 'Ver na fonte'),
          h('a', { className: 'botao', href: `#/editar/${r.id}` }, 'Editar dados e capa'),
          h('button', {
            className: 'perigo',
            onclick: async () => {
              if (!confirm(`Remover "${r.titulo}" da estante?`)) return;
              await gravar(r.id, { excluido: true });
              location.replace('#/');
            },
          }, 'Remover')))));
}

// ---------- Edição ----------

// Reduz a foto para caber numa célula da planilha (limite de 50 mil caracteres).
async function prepararFoto(arquivo) {
  const imagem = await createImageBitmap(arquivo);
  const quadro = document.createElement('canvas');
  for (let largura = 360; largura >= 120; largura -= 40) {
    quadro.width = largura;
    quadro.height = Math.round((imagem.height / imagem.width) * largura);
    quadro.getContext('2d').drawImage(imagem, 0, 0, quadro.width, quadro.height);
    for (const qualidade of [0.8, 0.65, 0.5]) {
      const dados = quadro.toDataURL('image/jpeg', qualidade);
      if (dados.length <= 45000) return dados;
    }
  }
  throw new Error('Não foi possível reduzir essa imagem.');
}

async function telaEdicao(r) {
  let capaNova = r.capa;
  const previa = h('div', {}, capa(r));
  const mostrar = (valor) => { capaNova = valor; previa.replaceChildren(capa({ ...r, capa: valor })); };
  const titulo = h('input', { value: r.titulo, required: true, maxLength: 300 });
  const tipo = h('select', {}, opcoes(TIPOS, r.tipo));
  const generos = h('input', { value: r.generos.join(', '), placeholder: 'Ação, Fantasia' });
  const sinopse = h('textarea', { value: r.sinopse, maxLength: 5000 });
  const endereco = h('input', {
    type: 'url', placeholder: 'https://…', value: enderecoSeguro(r.capa) ? r.capa : '',
    onchange: (e) => mostrar(e.target.value.trim()),
  });

  return h('form', {
    className: 'detalhe',
    onsubmit: async (e) => {
      e.preventDefault();
      await gravar(r.id, {
        titulo: titulo.value.trim() || r.titulo,
        tipo: tipo.value,
        generos: generos.value.split(',').map((g) => g.trim()).filter(Boolean),
        sinopse: sinopse.value.trim(),
        capa: capaNova,
      });
      location.replace(`#/obra/${r.id}`);
    },
  },
    h('div', { className: 'coluna' }, previa),
    h('div', { className: 'coluna' },
      h('h1', {}, 'Editar obra'),
      h('label', {}, 'Título', titulo),
      h('label', {}, 'Tipo', tipo),
      h('label', {}, 'Gêneros (separados por vírgula)', generos),
      h('label', {}, 'Link de uma imagem para a capa', endereco),
      h('label', {}, 'Ou escolha uma foto do aparelho',
        h('input', {
          type: 'file', accept: 'image/*',
          onchange: async (e) => {
            const arquivo = e.target.files[0];
            if (!arquivo) return;
            try { mostrar(await prepararFoto(arquivo)); } catch (erro) { avisar(erro.message); }
          },
        })),
      h('label', {}, 'Sinopse', sinopse),
      h('div', { className: 'linha' },
        h('button', { className: 'principal', type: 'submit' }, 'Salvar'),
        h('a', { className: 'botao', href: `#/obra/${r.id}` }, 'Cancelar'))));
}

// ---------- Ajustes ----------

async function telaAjustes() {
  const url = h('input', { type: 'url', value: config.ler('url'), placeholder: 'https://script.google.com/macros/s/…/exec' });
  const chave = h('input', { type: 'password', value: config.ler('chave'), autocomplete: 'off' });
  const situacao = h('p', { className: 'suave' }, rede.temScript()
    ? `Última sincronização: ${quando(Number(config.ler('sincronizadoEm', '0')))}`
    : 'Planilha ainda não configurada. Os dados ficam só neste aparelho.');
  const botao = h('button', { className: 'principal', type: 'submit' }, 'Salvar e sincronizar');

  return h('form', {
    className: 'coluna estreita',
    onsubmit: async (e) => {
      e.preventDefault();
      const destino = { url: url.value.trim(), chave: chave.value.trim() };
      botao.disabled = true;
      try {
        if (!destino.url && !destino.chave) {
          await rede.trocarDestino('', '');
          situacao.textContent = 'Sincronização desligada.';
          estado('');
          return;
        }
        if (!destino.url || !destino.chave) throw new Error('Preencha o link e a chave.');
        situacao.textContent = 'Testando conexão…';
        const teste = await rede.chamarScript('testar', {}, destino);
        await rede.trocarDestino(destino.url, destino.chave);
        await rede.sincronizar();
        estado('Sincronizado');
        if (!teste.versao) situacao.textContent = 'Planilha sincronizada, mas o script é de uma versão antiga. Atualize-o.';
        else if (teste.versao < 3) situacao.textContent = 'Planilha sincronizada, mas o script é de uma versão antiga. Atualize-o.';
        else situacao.textContent = teste.traducao
          ? 'Conectado. Planilha sincronizada e tradução funcionando.'
          : `Planilha sincronizada, mas a tradução falhou: ${teste.detalhe}`;
      } catch (erro) {
        situacao.textContent = erro.message;
      } finally {
        botao.disabled = false;
      }
    },
  },
    h('h1', {}, 'Ajustes'),
    h('section', { className: 'painel' },
      h('h2', {}, 'Sincronização com a Planilha Google'),
      h('label', {}, 'Link do app da Web (Apps Script)', url),
      h('label', {}, 'Chave secreta', chave),
      h('div', { className: 'linha' }, botao),
      situacao),
    h('p', { className: 'suave' }, 'Dados das obras fornecidos por ',
      h('a', { href: 'https://www.mangaupdates.com', target: '_blank', rel: 'noopener noreferrer' }, 'MangaUpdates'), ' e ',
      h('a', { href: 'https://anilist.co', target: '_blank', rel: 'noopener noreferrer' }, 'AniList'), '.'));
}

// ---------- Navegação ----------

const TELAS_DO_MENU = { adicionar: 'adicionar', vincular: 'adicionar', ajustes: 'ajustes', estante: 'estante', obra: 'estante', editar: 'estante' };

// Marca onde você está e atualiza as contagens da barra lateral.
async function atualizarMenu() {
  const [, rota = '', id] = location.hash.split('/');
  const registros = await ativos();
  const lista = rota === 'estante' && Object.hasOwn(SITUACOES, id || '') ? id : '';
  const atual = lista ? '' : TELAS_DO_MENU[rota] || 'painel';
  for (const link of document.querySelectorAll('[data-menu]')) {
    // No celular não há listas: "Estante" continua marcada ao ver uma delas.
    const marcada = link.dataset.menu === atual
      || (lista && link.dataset.menu === 'estante' && !matchMedia('(min-width: 900px)').matches);
    if (marcada) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.getElementById('total').textContent = registros.length || '';
  document.getElementById('listas').replaceChildren(...Object.entries(SITUACOES).map(([valor, rotulo]) => h('a', {
    href: `#/estante/${valor}`,
    'aria-current': lista === valor ? 'page' : undefined,
  }, rotulo, h('b', {}, String(registros.filter((r) => r.status === valor).length)))));
}

let desenho = 0;
async function desenhar() {
  // Encerra a digitação antes de ler os dados, para a nova tela já mostrar o valor salvo.
  if (tela.contains(document.activeElement)) document.activeElement.blur();
  const vez = ++desenho;
  const [, rota = '', id] = location.hash.split('/');
  const daObra = ['obra', 'editar', 'vincular'].includes(rota);
  let conteudo;
  try {
    const registro = daObra && id ? await banco.obter(id) : null;
    if (daObra && (!registro || registro.excluido)) { location.replace('#/'); return; }
    if (rota === 'adicionar') conteudo = await telaBusca();
    else if (rota === 'vincular') conteudo = await telaBusca(registro);
    else if (rota === 'obra') conteudo = await telaObra(registro);
    else if (rota === 'editar') conteudo = await telaEdicao(registro);
    else if (rota === 'ajustes') conteudo = await telaAjustes();
    else if (rota === 'estante') conteudo = await telaEstante(id);
    else conteudo = await telaPainel();
    await atualizarMenu();
  } catch (e) {
    conteudo = h('p', { className: 'vazio' }, `Não foi possível abrir a tela: ${e.message}`);
  }
  if (vez !== desenho) return;
  document.body.dataset.tela = rota || 'painel';
  tela.replaceChildren(...[conteudo].flat());
  if (focarBusca && rota === 'estante') {
    focarBusca = false;
    document.getElementById('busca-estante')?.focus();
  }
}

document.getElementById('lupa').addEventListener('click', () => {
  focarBusca = true;
  // Já na estante o endereço não muda, então o foco é aplicado aqui.
  document.getElementById('busca-estante')?.focus();
});
window.addEventListener('hashchange', () => { desenhar(); window.scrollTo(0, 0); });
window.addEventListener('online', () => sincronizarAgora());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizarAgora(); });

async function iniciar() {
  await desenhar();
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // Primeiro recebe o que mudou em outros aparelhos; depois busca capítulos novos.
  await sincronizarAgora();
  if (!navigator.onLine) return;
  try {
    const { feitos } = await rede.atualizarCapitulos();
    if (feitos) { agendarSync(); redesenhar(); }
  } catch {
    // Falha na busca automática ao abrir não atrapalha o uso; o botão mostra o motivo.
  }
}
iniciar();

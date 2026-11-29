import * as banco from './banco.js';
import * as rede from './rede.js';
import {
  TIPOS, SITUACOES, novoRegistro, ultimoCapitulo, capitulosNovos, lerNumero,
} from './modelo.js';

const { config } = banco;
const tela = document.getElementById('tela');
const filtros = { texto: '', status: 'lendo', tipo: '', ordem: 'novos' };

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

function capa(r, selo) {
  const caixa = h('div', { className: 'capa' }, h('span', {}, r.titulo || 'Sem capa'));
  if (enderecoSeguro(r.capa) || r.capa?.startsWith('data:image/')) {
    caixa.append(h('img', {
      src: r.capa, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer',
      onerror: (e) => e.target.remove(),
    }));
  }
  if (selo) caixa.append(h('b', { className: 'selo' }, selo));
  return caixa;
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
    if (recebidos) redesenhar();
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
}

// ---------- Estante ----------

async function telaEstante() {
  const registros = (await banco.todos()).filter((r) => !r.excluido);
  const grade = h('div', { className: 'grade' });
  const vazio = h('div', { className: 'vazio' });

  function preencher() {
    const termo = filtros.texto.trim().toLowerCase();
    const ordenar = {
      novos: (a, b) => (capitulosNovos(b) > 0) - (capitulosNovos(a) > 0) || b.atualizadoEm - a.atualizadoEm,
      recentes: (a, b) => b.atualizadoEm - a.atualizadoEm,
      titulo: (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'),
    }[filtros.ordem];
    const lista = registros
      .filter((r) => (!filtros.status || r.status === filtros.status)
        && (!filtros.tipo || r.tipo === filtros.tipo)
        && (!termo || `${r.titulo} ${r.generos.join(' ')}`.toLowerCase().includes(termo)))
      .sort(ordenar);

    grade.replaceChildren(...lista.map((r) => {
      const novos = capitulosNovos(r);
      return h('div', { className: 'item' },
        h('a', { className: 'cartao', href: `#/obra/${r.id}` },
          capa(r, novos ? `+${novos}` : ''),
          h('strong', {}, r.titulo),
          h('small', {}, `${TIPOS[r.tipo] || r.tipo} · Cap. ${r.atual} de ${ultimoCapitulo(r) ?? '?'}`)),
        r.status === 'lendo' && h('button', {
          className: 'mais-um',
          'aria-label': `Marcar mais um capítulo lido de ${r.titulo}`,
          onclick: async () => {
            const salvo = await banco.alterar(r.id, (x) => ({ ...x, atual: Math.floor(x.atual) + 1, atualizadoEm: Date.now(), sujo: true }));
            Object.assign(r, salvo);
            agendarSync();
            preencher();
          },
        }, '+1 capítulo'));
    }));
    vazio.hidden = lista.length > 0;
    vazio.textContent = registros.length
      ? 'Nada encontrado com esses filtros.'
      : 'Sua estante está vazia. Toque em "Adicionar" para começar.';
  }

  const botaoAtualizar = h('button', {
    onclick: async () => {
      botaoAtualizar.disabled = true;
      try {
        await rede.sincronizar();
        const { feitos, falhas } = await rede.atualizarCapitulos({
          forcar: true,
          progresso: (n, total) => estado(`Buscando capítulos ${n}/${total}…`),
        });
        estado('');
        await sincronizarAgora();
        avisar(feitos
          ? `${feitos} obra(s) verificada(s).${falhas ? ` ${falhas} falharam.` : ''}`
          : 'Nenhuma obra com busca automática para verificar.');
        desenhar();
      } catch (e) {
        estado('');
        avisar(e.message);
        botaoAtualizar.disabled = false;
      }
    },
  }, 'Atualizar capítulos');

  const chips = h('div', { className: 'chips' },
    Object.entries({ '': 'Todos', ...SITUACOES }).map(([valor, rotulo]) => h('button', {
      'aria-pressed': String(filtros.status === valor),
      onclick: (e) => {
        filtros.status = valor;
        for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        preencher();
      },
    }, rotulo)));

  preencher();
  return [
    h('div', { className: 'barra' },
      h('a', { className: 'botao principal', href: '#/adicionar' }, 'Adicionar'),
      botaoAtualizar),
    h('div', { className: 'barra' },
      h('input', {
        type: 'search', placeholder: 'Filtrar por título ou gênero', value: filtros.texto,
        'aria-label': 'Filtrar por título ou gênero',
        oninput: (e) => { filtros.texto = e.target.value; preencher(); },
      }),
      h('select', { 'aria-label': 'Tipo', onchange: (e) => { filtros.tipo = e.target.value; preencher(); } },
        opcoes({ '': 'Todos os tipos', ...TIPOS }, filtros.tipo)),
      h('select', { 'aria-label': 'Ordem', onchange: (e) => { filtros.ordem = e.target.value; preencher(); } },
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
        // Capa grande demais para uma célula da planilha é reduzida aqui.
        if (obra.capa?.startsWith('data:') && obra.capa.length > 45000) {
          obra = { ...obra, capa: await prepararFoto(await (await fetch(obra.capa)).blob()) };
        }
      } catch (e) {
        avisar(`Salvo sem completar os dados: ${e.message}`);
        if (obra.capa?.length > 45000) obra = { ...obra, capa: '' };
      }
      const dados = dadosDaBusca(obra);
      const agora = Date.now();
      const verificadoEm = obra.detalhado || !obra.mdId ? agora : 0;
      let id = alvo?.id;
      if (alvo) {
        // Mantém o título e a capa que você já tinha.
        await gravar(id, { ...dados, titulo: alvo.titulo, capa: alvo.capa || dados.capa, verificadoEm });
      } else {
        const registro = novoRegistro({ ...dados, verificadoEm, sujo: true });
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
        const { resultados, falha } = await rede.buscar(termo);
        const existentes = (await banco.todos()).filter((r) => !r.excluido);
        lista.replaceChildren(
          falha ? h('p', { className: 'suave' }, `A busca em português falhou (${falha}). Mostrando o AniList.`) : '',
          ...resultados.map((r) => {
            const ja = !alvo && existentes.some((x) => (r.mdId && x.mdId === r.mdId) || (r.anilistId && x.anilistId === r.anilistId));
            return h('div', { className: 'resultado painel' },
              capa(r),
              h('div', {},
                h('strong', {}, r.titulo),
                r.tituloOriginal && r.tituloOriginal !== r.titulo && h('div', { className: 'suave' }, r.tituloOriginal),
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

  return h('div', { className: 'coluna' },
    h('h1', {}, alvo ? 'Vincular busca automática' : 'Adicionar obra'),
    !rede.temScript() && h('p', { className: 'suave' },
      'Sem a planilha configurada, a busca usa só o AniList: sem títulos em português e sem o último capítulo de obras em lançamento.'),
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
  const resumo = h('p', { className: 'suave' });
  const atualizarResumo = () => {
    const novos = capitulosNovos(r);
    resumo.textContent = ultimoCapitulo(r) === null ? 'Último capítulo ainda desconhecido.'
      : novos ? `Faltam ${novos} capítulo(s).` : 'Você está em dia.';
  };
  async function mudar(mudancas) {
    Object.assign(r, mudancas);
    campoAtual.value = String(r.atual);
    atualizarResumo();
    await gravar(r.id, mudancas);
  }
  atualizarResumo();

  const fontes = [r.mdId && 'MangaDex', r.anilistId && 'AniList', r.muId && 'MangaUpdates'].filter(Boolean).join(', ');
  const automatico = Boolean(r.mdId || r.anilistId);
  const site = ['MangaDex', 'AniList', 'MangaUpdates'].find((n) => r.link?.includes(`${n.toLowerCase()}.`));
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
    disabled: !automatico || (!r.anilistId && !rede.temScript()),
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

  return h('div', { className: 'detalhe' },
    h('div', { className: 'coluna' },
      capa(r),
      enderecoSeguro(r.link) && h('a', { className: 'botao', href: r.link, target: '_blank', rel: 'noopener noreferrer' },
        site ? `Ver no ${site}` : 'Ver na fonte')),
    h('div', { className: 'coluna' },
      h('h1', {}, r.titulo),
      h('div', { className: 'generos' }, h('span', {}, TIPOS[r.tipo] || r.tipo), r.generos.map((g) => h('span', {}, g))),
      h('section', { className: 'painel' },
        h('h2', {}, 'Capítulo atual'),
        h('div', { className: 'contador' },
          h('button', { 'aria-label': 'Voltar um capítulo', onclick: () => mudar({ atual: Math.max(0, Math.ceil(r.atual) - 1) }) }, '−'),
          campoAtual,
          h('button', { 'aria-label': 'Avançar um capítulo', onclick: () => mudar({ atual: Math.floor(r.atual) + 1 }) }, '+')),
        resumo,
        ultimoCapitulo(r) !== null && h('button', { onclick: () => mudar({ atual: ultimoCapitulo(r) }) }, 'Marcar como em dia'),
        h('label', {}, 'Situação',
          h('select', { onchange: (e) => mudar({ status: e.target.value }) }, opcoes(SITUACOES, r.status)))),
      h('section', { className: 'painel' },
        h('h2', {}, `Último capítulo: ${ultimoCapitulo(r) ?? '?'}`),
        h('p', { className: 'suave' }, automatico
          ? `Busca automática: ${r.ultimoAuto ?? 'sem número'} (${fontes}, ${quando(r.verificadoEm)})`
          : 'Esta obra não está ligada à busca automática.'),
        r.publicacao && h('p', { className: 'suave texto' }, `Publicação: ${r.publicacao}`),
        h('label', {}, 'Informar manualmente (vale o maior número)',
          h('input', {
            inputMode: 'decimal', value: r.ultimoManual ?? '', placeholder: 'opcional',
            onchange: async (e) => { await mudar({ ultimoManual: lerNumero(e.target.value) }); desenhar(); },
          })),
        h('div', { className: 'linha' },
          botaoVerificar,
          h('a', { className: 'botao', href: `#/vincular/${r.id}` }, automatico ? 'Trocar vínculo' : 'Vincular'))),
      h('h2', {}, 'Sinopse'),
      h('p', { className: 'texto' }, r.sinopse || 'Sem sinopse.'),
      botaoTraduzir && h('div', { className: 'linha' }, botaoTraduzir),
      h('div', { className: 'linha' },
        h('a', { className: 'botao', href: `#/editar/${r.id}` }, 'Editar dados e capa'),
        h('button', {
          className: 'perigo',
          onclick: async () => {
            if (!confirm(`Remover "${r.titulo}" da estante?`)) return;
            await gravar(r.id, { excluido: true });
            location.replace('#/');
          },
        }, 'Remover'))));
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
    className: 'coluna',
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
        if (!teste.versao) situacao.textContent = 'Planilha sincronizada, mas o script é de uma versão antiga. Atualize-o para buscar em português.';
        else situacao.textContent = teste.mangadex
          ? 'Conectado. Planilha sincronizada e MangaDex respondendo.'
          : `Planilha sincronizada, mas o MangaDex não respondeu: ${teste.detalhe}`;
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
      h('a', { href: 'https://mangadex.org', target: '_blank', rel: 'noopener noreferrer' }, 'MangaDex'), ', ',
      h('a', { href: 'https://www.mangaupdates.com', target: '_blank', rel: 'noopener noreferrer' }, 'MangaUpdates'), ' e ',
      h('a', { href: 'https://anilist.co', target: '_blank', rel: 'noopener noreferrer' }, 'AniList'), '.'));
}

// ---------- Navegação ----------

let desenho = 0;
async function desenhar() {
  // Encerra a digitação antes de ler os dados, para a nova tela já mostrar o valor salvo.
  if (tela.contains(document.activeElement)) document.activeElement.blur();
  const vez = ++desenho;
  const [, rota = '', id] = location.hash.split('/');
  let conteudo;
  try {
    const registro = id ? await banco.obter(id) : null;
    if (id && (!registro || registro.excluido)) { location.replace('#/'); return; }
    if (rota === 'adicionar') conteudo = await telaBusca();
    else if (rota === 'vincular') conteudo = await telaBusca(registro);
    else if (rota === 'obra') conteudo = await telaObra(registro);
    else if (rota === 'editar') conteudo = await telaEdicao(registro);
    else if (rota === 'ajustes') conteudo = await telaAjustes();
    else conteudo = await telaEstante();
  } catch (e) {
    conteudo = h('p', { className: 'vazio' }, `Não foi possível abrir a tela: ${e.message}`);
  }
  if (vez === desenho) tela.replaceChildren(...[conteudo].flat());
}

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

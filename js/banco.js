// Cópia local dos dados (IndexedDB). É ela que permite usar o app sem internet.

let conexao;

function abrir() {
  conexao ||= new Promise((ok, erro) => {
    const pedido = indexedDB.open('minha-estante', 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore('registros', { keyPath: 'id' });
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => erro(pedido.error);
  });
  return conexao;
}

// Executa "acao" numa única transação e só resolve depois de gravado.
async function transacao(modo, acao) {
  const db = await abrir();
  return new Promise((ok, erro) => {
    const t = db.transaction('registros', modo);
    const resultado = acao(t.objectStore('registros'));
    t.oncomplete = () => ok(resultado?.result);
    t.onerror = t.onabort = () => erro(t.error);
  });
}

export const todos = () => transacao('readonly', (s) => s.getAll());
export const obter = (id) => transacao('readonly', (s) => s.get(id));

// Lê e grava na mesma transação, para uma alteração não atropelar outra.
// "mudar" recebe o registro guardado e devolve o novo (ou nada, para não gravar).
export function alterar(id, mudar) {
  let novo;
  return transacao('readwrite', (s) => {
    const pedido = s.get(id);
    pedido.onsuccess = () => {
      novo = mudar(pedido.result);
      if (novo) s.put(novo);
    };
  }).then(() => novo);
}

export const salvar = (registro) => transacao('readwrite', (s) => { s.put(registro); }).then(() => registro);

// Alteração feita por você: marca a data e deixa pendente de envio.
export const editar = (id, mudancas) =>
  alterar(id, (r) => r && { ...r, ...mudancas, atualizadoEm: Date.now(), sujo: true });

export const config = {
  ler(chave, padrao = '') {
    try { return localStorage.getItem('estante.' + chave) ?? padrao; } catch { return padrao; }
  },
  gravar(chave, valor) {
    localStorage.setItem('estante.' + chave, valor);
  },
};

// Permite abrir o app sem internet e guarda as capas já vistas.
const APP = 'estante-app-v2';
const CAPAS = 'estante-capas-v1';
const ARQUIVOS = [
  './', 'index.html', 'estilo.css', 'manifest.webmanifest',
  'js/app.js', 'js/modelo.js', 'js/banco.js', 'js/rede.js', 'js/icones.js',
  'icones/icone-192.png', 'icones/icone-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith('estante-') && n !== APP && n !== CAPAS).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// Arquivos do app: tenta a versão nova e usa a guardada se estiver sem internet.
async function arquivoDoApp(pedido) {
  const cache = await caches.open(APP);
  try {
    const resposta = await fetch(pedido, { cache: 'no-cache' });
    if (resposta.ok) cache.put(pedido, resposta.clone());
    return resposta;
  } catch (erro) {
    const guardado = await cache.match(pedido, { ignoreSearch: true });
    if (guardado) return guardado;
    throw erro;
  }
}

// Capas: usa a guardada; mantém no máximo 300.
async function imagem(pedido) {
  const cache = await caches.open(CAPAS);
  const guardada = await cache.match(pedido);
  if (guardada) return guardada;
  const resposta = await fetch(pedido);
  if (resposta.ok || resposta.type === 'opaque') {
    await cache.put(pedido, resposta.clone()).catch(() => {});
    const chaves = await cache.keys();
    await Promise.all(chaves.slice(0, Math.max(0, chaves.length - 300)).map((k) => cache.delete(k)));
  }
  return resposta;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.destination === 'image' && url.origin !== location.origin) e.respondWith(imagem(request));
  else if (url.origin === location.origin) e.respondWith(arquivoDoApp(request));
});

// Regras dos registros. Sem acesso à tela nem à rede.

export const TIPOS = { manga: 'Mangá', manhwa: 'Manhwa', manhua: 'Manhua', novel: 'Novel' };

export const SITUACOES = {
  lendo: 'Lendo',
  planejado: 'Quero ler',
  pausado: 'Pausado',
  concluido: 'Concluído',
  abandonado: 'Abandonado',
};

const GENEROS_PT = {
  Action: 'Ação', Adventure: 'Aventura', Comedy: 'Comédia', Drama: 'Drama', Fantasy: 'Fantasia',
  Horror: 'Terror', Mystery: 'Mistério', Psychological: 'Psicológico', Romance: 'Romance',
  'Sci-fi': 'Ficção científica', 'Sci-Fi': 'Ficção científica', 'Slice of Life': 'Cotidiano',
  Supernatural: 'Sobrenatural', Thriller: 'Suspense', Sports: 'Esportes', Historical: 'Histórico',
  'Martial Arts': 'Artes marciais', 'School Life': 'Vida escolar', Tragedy: 'Tragédia',
  'Mature': 'Adulto', Medical: 'Médico', Crime: 'Crime', Superhero: 'Super-herói', Philosophical: 'Filosófico',
  "Boys' Love": 'Romance entre homens', "Girls' Love": 'Romance entre mulheres', 'Magical Girls': 'Garota mágica', Music: 'Música', 'Gender Bender': 'Troca de gênero', 'Mahou Shoujo': 'Garota mágica',
};

export const traduzirGeneros = (lista) => (lista || []).map((g) => GENEROS_PT[g] || g);

export function novoRegistro(dados = {}) {
  const agora = Date.now();
  return {
    id: crypto.randomUUID(),
    titulo: '',
    tipo: 'manga',
    status: 'lendo',
    atual: 0,
    ultimoAuto: null,
    ultimoManual: null,
    generos: [],
    sinopse: '',
    capa: '',
    muId: '',
    anilistId: '',
    mdId: '',
    link: '',
    publicacao: '',
    verificadoEm: 0,
    criadoEm: agora,
    atualizadoEm: agora,
    excluido: false,
    ...dados,
  };
}

// Junta duas versões do mesmo registro. Os campos que você edita seguem
// "atualizadoEm". Os automáticos se completam: fica o maior último capítulo,
// e uma busca feita num aparelho desatualizado não apaga o que você marcou.
// Em caso de empate, vale a versão "a".
// A mesma regra existe em apps-script/Codigo.gs.
export function mesclar(a, b) {
  if (!a) return b;
  if (!b) return a;
  const usuario = b.atualizadoEm > a.atualizadoEm ? b : a;
  // Dados automáticos de outra obra (vínculo trocado) não são aproveitados.
  if (!mesmaObra(usuario, usuario === a ? b : a)) return { ...usuario };
  const [novo, velho] = b.verificadoEm > a.verificadoEm ? [b, a] : [a, b];
  return {
    ...usuario,
    muId: novo.muId || velho.muId || '',
    ultimoAuto: Math.max(a.ultimoAuto || 0, b.ultimoAuto || 0) || null,
    publicacao: novo.publicacao || velho.publicacao || '',
    verificadoEm: Math.max(a.verificadoEm, b.verificadoEm),
  };
}

// A obra é a escolhida por você; o código do MangaUpdates é preenchido depois.
export const mesmaObra = (a, b) =>
  ['anilistId', 'mdId'].every((c) => String(a[c] || '') === String(b[c] || ''));

export function ultimoCapitulo(r) {
  const maior = Math.max(r.ultimoAuto || 0, r.ultimoManual || 0);
  return maior > 0 ? maior : null;
}

export function capitulosNovos(r) {
  const ultimo = ultimoCapitulo(r);
  if (ultimo === null) return 0;
  return Math.max(0, Math.round((ultimo - (r.atual || 0)) * 10) / 10);
}

// Porcentagem lida, ou nulo quando o último capítulo é desconhecido.
// Arredonda para baixo: só chega a 100 quando não falta nada.
export function progresso(r) {
  const ultimo = ultimoCapitulo(r);
  if (ultimo === null) return null;
  return Math.min(100, Math.floor(((r.atual || 0) / ultimo) * 100));
}

export function lerNumero(texto) {
  const limpo = String(texto ?? '').trim().replace(',', '.');
  if (limpo === '') return null;
  const n = Number(limpo);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Ícones desenhados em SVG, sem depender de arquivos ou fontes externas.

const TRACOS = {
  estante: 'M4 4v16M9 4v16M14 5l5 15',
  check: 'm4 12 5 5L20 6',
  busca: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M21 21l-5-5',
};

export function icone(nome) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icone');
  svg.setAttribute('aria-hidden', 'true');
  const traco = document.createElementNS(ns, 'path');
  traco.setAttribute('d', TRACOS[nome]);
  svg.append(traco);
  return svg;
}

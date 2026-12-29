import * as T from 'three';
import type { Materiais } from './acabamento';
import { caixa, cobre, disco, ferro, fio, giro, grupo, marfim, peca, serie, torno, type XYZ } from './modelo';
import { sorteio } from './sorteio';

import { rocha, superficie } from './superficies';

export function nicho(g: T.Group, m: Materiais, cor: string, frio = false, largura = 3.98) {
  const cimento = frio ? '#848895' : '#aa9685';
  const meio = largura / 2, vao = largura - .32;
  rocha(g, m, cimento, [0, -.26, 0], [largura, .52, 2.42], .057);
  caixa(g, m.rocha, '#47372e', [0, -.29, 1.207], [largura - .24, .33, .025]);
  caixa(g, m.metal, cor, [0, -.08, 1.215], [largura - .36, .027, .018]);
  caixa(g, m.rocha, '#3d312b', [0, 1.53, -1.13], [largura - .17, 3.1, .16]);
  const base = new T.Color(frio ? '#3b475a' : '#594333');
  const luz = new T.Color(frio ? '#697990' : '#ffac54');
  const oclusao = (dist: number) => .21 + .79 * (1 - Math.exp(-Math.max(0, dist) * 5));
  superficie(g, m.rocha, [0, 1.503, -1.044], vao, 2.966, false, 30, 18, (x, y) => {
    const borda = Math.min(vao / 2 - Math.abs(x), y, 2.97 - y);
    const cone = Math.exp(-((x / (.53 + .45 * (2.5 - y))) ** 2) - ((y - 1.43) ** 2) * 1.32);
    return luz.clone().multiplyScalar(cone * (frio ? .47 : 1.12)).add(base).multiplyScalar(oclusao(borda));
  });
  for (const s of [-1, 1]) {
    rocha(g, m, cimento, [(meio - .08) * s, 1.51, -.09], [.16, 3.14, 2.21], .037);
    caixa(g, m.rocha, frio ? '#3f4146' : '#584132', [(meio - .159) * s, 1.51, -.06], [.012, 2.97, 1.98]);
    caixa(g, m.metal, ferro, [(meio - .18) * s, 1.52, -.84], [.03, 3.02, .065]);
    caixa(g, m.metal, cobre, [(meio - .188) * s, 1.52, -.73], [.037, 3.02, .033]);
  }
  rocha(g, m, cimento, [0, 3.08, -.09], [largura, .21, 2.22], .046);
  for (let i = 0; i < 7; i++) {
    const z = -.93 + i * .322;
    caixa(g, m.madeira, '#69452f', [0, .004, z], [vao - .01, .067, .32], .006);
    const madeira = new T.Color(frio ? '#574f4a' : ['#844628', '#925333', '#7e4225', '#915a38'][i % 4]);
    const topo = superficie(g, m.madeira, [0, .04, z], vao - .015, .317, true, 24, 3, (x, fundo) => {
      const mancha = Math.exp(-((x / (largura * .27)) ** 2) - ((fundo - .53) ** 2) * 1.13);
      return luz.clone().multiplyScalar(mancha * (frio ? .38 : .92)).add(madeira)
        .multiplyScalar(oclusao(Math.min(vao / 2 - Math.abs(x), fundo + 1.11)));
    });
    const uv = topo.attributes.uv;
    for (let j = 0; j < uv.count; j++)uv.setXY(j, (i + uv.getY(j)) / 7, uv.getX(j));
  }
  caixa(g, m.luz, cor, [0, 2.945, .79], [vao - .16, .022, .045]);
  caixa(g, m.metal, ferro, [0, 2.917, .79], [vao - .08, .022, .058]);
  disco(g, m.metal, ferro, [0, 2.806, .22], .016, .396);
  disco(g, m.metal, ferro, [0, 2.695, .22], .092, .18);
  disco(g, m.metal, cobre, [0, 2.605, .22], .115, .04);
  peca(g, m.metal, '#413935', torno([[.45, 0], [.46, .024], [.36, .126], [.2, .19], [.1, .2], [0, .2]], 32), [0, 2.4, .22]);
  const filamento = frio ? '#c9e1ff' : '#ffdc9a';
  disco(g, m.luz, filamento, [0, 2.397, .22], .447, .035, [0, 0, 0], 32);
  peca(g, m.luz, filamento, torno([[0, 0], [.067, .012], [.119, .048], [.129, .1]], 16), [0, 2.312, .22]);
  const lampada = new T.PointLight(frio ? '#bad3ff' : '#ffae5d', frio ? .61 : 2.5, 3.4);
  lampada.position.set(0, 2.21, .25);
  g.add(lampada);
  m.apoiar(g, [0, -.525, 0], largura * 1.34, 3.45);
}

export function planta(g: T.Group, m: Materiais, pos: XYZ, escala = 1) {
  const vaso = grupo(g, pos);
  vaso.scale.setScalar(escala);
  const r = sorteio(Math.round(913 + pos[0] * 113));
  peca(vaso, m.rocha, '#994628', torno([[.19, 0], [.22, .025], [.266, .36], [.28, .38], [.28, .43], [.24, .43], [.24, .36]]), [0, 0, 0]);
  disco(vaso, m.pedra, '#302219', [0, .395, 0], .24, .023);
  for (let j = 0; j < 7; j++) {
    const dx = (j - 3) * .143;
    const ponta = .04 + r() * .87;
    const pontos: XYZ[] = [[0, .39, 0], [dx, .64 + r() * .11, .16], [dx * 1.14, .395, .395], [dx * 1.31, -ponta, .56]];
    const haste = new T.CatmullRomCurve3(pontos.map(v => new T.Vector3(...v)));
    fio(vaso, m.tinta, '#35512b', pontos, .009, 12);
    for (let i = 0; i < 9; i++) {
      const t = .12 + i * .105, lado = i % 2 ? 1 : -1;
      const origem = haste.getPoint(t);
      const tamanho = .18 + r() * .14;
      const folha = new T.PlaneGeometry(1, 1, 4, 6);
      const p = folha.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const a = p.getX(k) * 2, b = .5 - p.getY(k);
        const largura = Math.pow(Math.max(0, Math.sin(b * Math.PI)), .69) * (.49 - .21 * b);
        p.setXYZ(k, a * largura * tamanho, -b * tamanho, (.27 * Math.sin(b * 3.65) - .14 * Math.abs(a) * largura * 2) * tamanho);
      }
      folha.computeVertexNormals();
      const tom = ['#173e24', '#265c32', '#3c7135', '#254e24', '#477637'][Math.floor(r() * 5)];
      peca(vaso, m.tinta, tom, folha, origem.toArray(), [-.58 + r() * .83, r() - .5, lado * (.39 + r() * .98)]);
    }
  }
}

// Painel vetorial em relevo, sem texto nem imagens externas. Frente em +Z.
export function painel(pai: T.Group, m: Materiais, pos: XYZ, escala: number, cor: string) {
  const g = grupo(pai, pos, [-.15, 0, 0]);
  g.scale.setScalar(escala);
  caixa(g, m.metal, '#383535', [0, 0, 0], [2, 1.35, .11], .055);
  caixa(g, m.luz, '#f7ede0', [0, 0, .058], [1.89, 1.225, .012]);
  caixa(g, m.tinta, '#25393e', [-.73, 0, .07], [.43, 1.22, .012]);
  disco(g, m.luz, cor, [-.825, .44, .082], .06, .009, [giro, 0, 0]);
  serie(g, m.luz, '#91a9aa', [.25, .033, .01], Array.from({ length: 4 }, (_, i) => [-.73, .21 - i * .155, .081]));
  caixa(g, m.tinta, '#324047', [-.079, .443, .072], [.58, .07, .011]);
  caixa(g, m.luz, cor, [.71, .443, .075], [.29, .115, .02]);
  for (let j = 0; j < 3; j++) {
    const y = .198 - j * .265;
    caixa(g, m.tinta, marfim, [.22, y, .071], [1.296, .22, .012]);
    disco(g, m.tinta, ['#dfab79', '#86b4ba', '#ca967e'][j], [-.3, y, .086], .071, .013, [giro, 0, 0]);
    caixa(g, m.tinta, '#646765', [.075, y, .085], [.47 - j * .064, .041, .012]);
    caixa(g, m.tinta, j === 1 ? cor : '#b3c3bc', [.65, y, .085], [.26, .083, .012]);
  }
}

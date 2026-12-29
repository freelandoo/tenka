import * as T from 'three';
import type { Materiais } from './acabamento';
import { caixa, cobre, disco, ferro, fio, giro, grupo, marfim, peca, serie, torno, type XYZ } from './modelo';
import { sorteio } from './sorteio';

export function nicho(g: T.Group, m: Materiais, cor: string, frio = false) {
  const cimento = frio ? '#958e87' : '#bca38b';
  caixa(g, m.pedra, cimento, [0, -.26, 0], [3.98, .52, 2.42], .065);
  caixa(g, m.pedra, '#544037', [0, -.29, 1.207], [3.74, .33, .025]);
  caixa(g, m.metal, cor, [0, -.08, 1.215], [3.62, .027, .018]);
  caixa(g, m.pedra, '#786050', [0, 1.53, -1.13], [3.81, 3.1, .16]);
  for (const s of [-1, 1]) {
    caixa(g, m.pedra, cimento, [1.91 * s, 1.51, -.09], [.16, 3.14, 2.21], .048);
    caixa(g, m.metal, ferro, [1.816 * s, 1.52, -.84], [.03, 3.02, .065]);
    caixa(g, m.metal, cobre, [1.81 * s, 1.52, -.73], [.037, 3.02, .033]);
  }
  caixa(g, m.pedra, cimento, [0, 3.08, -.09], [3.98, .21, 2.22], .058);
  for (let i = 0; i < 7; i++) {
    const madeira = ['#925635', '#a6673e', '#8d5435', '#9b633d'][i % 4];
    const tabua = caixa(g, m.madeira, madeira, [0, .005, -.93 + i * .322], [3.65, .07, .319], .008);
    const uv = tabua.geometry.attributes.uv;
    for (let j = 0; j < uv.count; j++) uv.setX(j, (uv.getX(j) + i) / 7);
  }
  caixa(g, m.luz, cor, [0, 2.945, .79], [3.5, .035, .045]);
  caixa(g, m.metal, ferro, [0, 2.91, .79], [3.58, .022, .058]);
  disco(g, m.metal, ferro, [0, 2.77, .22], .016, .44);
  disco(g, m.metal, ferro, [0, 2.62, .22], .092, .18);
  disco(g, m.metal, cobre, [0, 2.54, .22], .115, .04);
  peca(g, m.metal, '#3c3430', torno([[.45, 0], [.46, .024], [.36, .126], [.2, .19], [.1, .2], [0, .2]], 24), [0, 2.33, .22]);
  disco(g, m.luz, frio ? '#d7e8ff' : '#fff4bb', [0, 2.329, .22], .444, .016, [0, 0, 0], 24);
  const lampada = new T.PointLight(frio ? '#bfd9ff' : '#ffbe72', frio ? .95 : 3.6, 4);
  lampada.position.set(0, 2.22, .24);
  g.add(lampada);
  m.apoiar(g, [0, -.525, 0], 5.2, 3.45);
}

export function planta(g: T.Group, m: Materiais, pos: XYZ, escala = 1) {
  const vaso = grupo(g, pos);
  vaso.scale.setScalar(escala);
  const r = sorteio(97);
  peca(vaso, m.pedra, '#a45732', torno([[.19, 0], [.22, .025], [.266, .36], [.28, .38], [.28, .43], [.24, .43], [.24, .36]]), [0, 0, 0]);
  disco(vaso, m.pedra, '#352516', [0, .395, 0], .24, .023);
  for (let j = 0; j < 5; j++) {
    const dx = (j - 2) * .23;
    const ponta = .09 + r() * .64;
    fio(vaso, m.tinta, '#616029', [[0, .39, 0], [dx, .66, .16], [dx, .4, .39], [dx * 1.35, -ponta, .48]], .01, 9);
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const folha = new T.PlaneGeometry(.27, .33, 4, 3);
      const p = folha.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), y = p.getY(k);
        p.setXYZ(k, x * (.14 + Math.sin((y + .165) * 8)), y, Math.abs(x) * .52 + y * y * 2);
      }
      folha.computeVertexNormals();
      peca(vaso, m.tinta, ['#677022', '#94a039', '#465322', '#899126'][Math.floor(r() * 4)], folha,
        [dx * (1 + t * .34) + (i % 2 ? .08 : -.08), .66 - t * (.66 + ponta), .32 + .23 * t + r() * .09],
        [-.5 + r(), r() - .5, (i % 2 ? 1 : -1) * (.47 + r() * .57)]);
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

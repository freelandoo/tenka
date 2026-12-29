import * as T from 'three';
import { CORES, type Ramo } from '../contrato';
import { enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, cobre, disco, ferro, fio, giro, grupo, liberar, marfim, peca, serie, unir, type XYZ } from './modelo';
import { nicho, painel, planta } from './nicho';
import type { Materiais } from './acabamento';
import { sorteio } from './sorteio';

const ciano = CORES.tech.cor;

function ramo(g: T.Group, m: Materiais, tipo: Ramo) {
  for (const s of [-1, 1]) {
    const parede = grupo(g, [s * 2.04, .48, -.834]);
    parede.scale.y = .947;
    caixa(parede, m.madeira, '#8d5936', [0, .55, 0], [1.35, .067, .401]);
    if (tipo === 'oficina') {
      caixa(parede, m.metal, '#4c5557', [0, 1.49, -.14], [1.25, 1.68, .095]);
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * .228, y = 2.113 - i * .097;
        disco(parede, m.metal, cobre, [x, y, -.063], .033, .085, [giro, 0, 0]);
        const ferramenta = grupo(parede, [x, y, 0], [0, 0, Math.sin(i * 3.2) * .082]);
        if (i < 3) {
          fio(ferramenta, m.metal, '#cbc3b6', [[-.069, .05, 0], [-.071, -.02, 0], [0, -.074, 0], [.071, -.02, 0], [.069, .05, 0]], .024, 9);
          caixa(ferramenta, m.metal, '#ccc1ad', [0, -.443, 0], [.071, .771, .041]);
          disco(ferramenta, m.metal, '#bcae9b', [0, -.842, 0], .077, .045, [giro, 0, 0]);
          disco(ferramenta, m.tinta, ferro, [0, -.842, .025], .039, .01, [giro, 0, 0], 6);
        } else {
          disco(ferramenta, m.tinta, i === 3 ? ciano : '#d69643', [0, -.157, 0], .071, .39);
          disco(ferramenta, m.metal, '#c9bfb3', [0, -.523, 0], .021, .35);
        }
      }
    } else if (tipo === 'clinica') {
      const tubo = '#358b8b';
      fio(parede, m.metal, '#eee0cf', [[-.36, 2.33, 0], [-.527, 2.3, 0], [-.45, 1.86, 0], [-.22, 1.69, 0], [.02, 1.88, 0], [.09, 2.3, 0], [-.06, 2.33, 0]], .022);
      fio(parede, m.tinta, tubo, [[-.22, 1.69, 0], [-.17, 1.24, 0], [.33, 1.238, 0], [.395, 1.78, 0]], .043);
      disco(parede, m.metal, '#a4b7bd', [.395, 1.78, 0], .151, .096, [giro, 0, 0]);
      disco(parede, m.tinta, marfim, [.395, 1.78, .052], .117, .022, [giro, 0, 0]);
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * .284, h = .248 + (i % 3) * .082;
        disco(parede, m.tinta, i % 2 ? '#986843' : marfim, [x, .59 + h / 2, 0], .108, h);
        disco(parede, m.tinta, tubo, [x, .641 + h, 0], .074, .104);
        disco(parede, m.tinta, '#9bd7d1', [x, .59 + h / 2, 0], .109, .091);
      }
    } else {
      disco(parede, m.metal, cobre, [0, 2.25, 0], .032, 1.32, [0, 0, giro]);
      for (let i = 0; i < 4; i++) {
        const cabide = grupo(parede, [-.432 + i * .29, 2.245, 0], [0, -.98, 0]);
        fio(cabide, m.metal, '#e7c088', [[.046, .012, 0], [0, .05, 0], [-.045, .01, 0], [0, -.102, 0]], .012, 6);
        const cor = ['#659999', marfim, '#a57560', '#2c4e58'][i];
        caixa(cabide, m.pedra, cor, [0, -.57, 0], [.42, .827, .096], .043);
        for (const lado of [-1, 1])
          caixa(cabide, m.pedra, cor, [lado * .237, -.289, 0], [.171, .314, .108], .045, [0, 0, lado * .42]);
      }
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * .395;
        caixa(parede, m.pedra, '#bd8657', [x, .748, 0], [.379, .325, .331]);
        caixa(parede, m.tinta, '#e0bb89', [x, .748, .168], [.075, .316, .009]);
      }
    }
  }
}

function antes(g: T.Group, m: Materiais) {
  const r = sorteio(42);
  for (const [x, z, n] of [[-2.16, -.06, 32], [-1.88, .68, 12], [.92, -.17, 21], [2.15, .25, 7]]) {
    for (let i = 0; i < n; i++) {
      caixa(g, m.pedra, ['#efe1ca', '#c5b39e', '#dfd6c4', '#e6e1da'][i % 4],
        [x + r() * .18 - .08 + i * .003, .058 + i * .033, z + r() * .034], [.973, .031, .664], .009, [0, r() * .5 - .275, .065 * Math.sin(i * .41)]);
    }
    m.apoiar(g, [x, .043, z], 1.7, 1.43);
  }
  const caderno = grupo(g, [.19, .095, .79], [0, -.29, 0]);
  caixa(caderno, m.tinta, '#683923', [0, 0, 0], [1.17, .097, .621]);
  caixa(caderno, m.pedra, marfim, [0, .054, 0], [1.12, .038, .6]);
  serie(caderno, m.metal, ferro, [.024, .042, .108], Array.from({ length: 13 }, (_, i) => [(i - 6) * .079, .081, -.281]));
  for (let i = 0; i < 4; i++) caixa(caderno, m.tinta, '#79655d', [-.117, .077, -.145 + .108 * i], [.731 - r() * .31, .006, .02]);
  disco(caderno, m.metal, cobre, [.359, .115, .03], .031, .64, [giro, 0, .26]);
  const tel = grupo(g, [-.735, .512, .057], [-.51, .125, -.035]);
  caixa(tel, m.tinta, ferro, [0, 0, 0], [1.022, .823, .279], .079);
  caixa(tel, m.luz, '#f98562', [.1, .189, .151], [.53, .2, .032]);
  serie(tel, m.metal, '#a8a199', [.123, .09, .054], Array.from({ length: 9 }, (_, i) => [(i % 3 - 1) * .176 + .105, -.046 - .121 * Math.floor(i / 3), .157]));
  caixa(tel, m.tinta, '#171717', [-.346, 0, .227], [.217, .916, .225], .09);
  for (const s of [-1, 1]) caixa(tel, m.tinta, '#211e20', [-.346, s * .364, .29], [.301, .263, .29], .091);
  m.apoiar(g, [-.73, .043, .08], 1.8, 1.3);
  caixa(g, m.tinta, ferro, [-.75, .22, -.12], [1.01, .35, .53], .06);
  const cabo: XYZ[] = [];
  for (let j = 0; j <= 36; j++) {
    const t = j / 36;
    cabo.push([-1.11 - .227 * Math.sin(Math.PI * t) + .028 * Math.cos(j * 1.4),
    .287 - .19 * Math.sin(Math.PI * t) + .024 * Math.sin(j * 1.4), .49 + .55 * Math.sin(Math.PI * t) - .48 * t]);
  }
  fio(g, m.tinta, '#22242a', cabo, .019, 48);
  // As folhas passam pela borda da bancada e fazem uma dobra sob o próprio peso.
  for (const [j, x] of [-2.38, -1.58, -.69, .87, 1.96].entries()) {
    const folha = new T.PlaneGeometry(.53 + r() * .22, .82, 5, 12);
    const p = folha.attributes.position;
    const altura = [.445, .445, .058, .062, .083][j];
    for (let k = 0; k < p.count; k++) {
      const u = p.getX(k), v = .41 - p.getY(k);
      const dobra = Math.max(0, v - .41 + u * .22);
      p.setXYZ(k, u + .16 * v * (j % 2 ? 1 : -1), altura + .045 * v + .009 * Math.sin(u * 8) - dobra * dobra * 1.73,
        v - .41 - .99 * dobra * dobra);
    }
    folha.computeVertexNormals();
    peca(g, m.pedra, j % 2 ? '#d2c6b3' : '#f4f0e2', folha, [x, 0, 1.226], [0, (r() - .5) * .32, 0]);
  }
  for (const [i, x] of [-1.38, .34, 1.52].entries()) {
    const pasta = grupo(g, [x, .067 + i * .007, -.4], [0, r() - .5, 0]);
    caixa(pasta, m.pedra, '#c49a73', [0, 0, 0], [.82, .044, .68]);
    caixa(pasta, m.tinta, '#bf5836', [.254, .024, .3], [.18, .01, .165]);
  }
}

function depois(g: T.Group, m: Materiais) {
  const tablet = grupo(g, [1.022, .721, .282], [-.126, -.15, 0]);
  painel(tablet, m, [0, 0, 0], .952, ciano);
  caixa(tablet, m.metal, '#545052', [0, -.333, -.194], [.722, .724, .067], .02, [.471, 0, 0]);
  m.apoiar(g, [1.02, .043, .454], 2.8, 1.34);
  for (let i = 0; i < 3; i++) {
    const y = .105 + i * .191;
    caixa(g, m.metal, '#425155', [-1.49, y, .16], [1.076, .055, .822]);
    caixa(g, m.pedra, marfim, [-1.49, y + .087, .16], [.959, .104, .75]);
    for (const s of [-1, 1]) caixa(g, m.metal, '#455054', [-1.49 + s * .518, y + .061, .16], [.036, .175, .819]);
  }
  m.apoiar(g, [-1.49, .043, .16], 1.88, 1.55);
  planta(g, m, [-2.439, .041, .43], .65);
  const fluxo = grupo(g, [0, 1.906, -.492]);
  fio(fluxo, m.luz, ciano, [[-.965, 0, 0], [-.48, .04, 0], [0, 0, 0], [.48, .04, 0], [.965, 0, 0]], .011);
  for (let i = 0; i < 3; i++) {
    const icone = grupo(fluxo, [(i - 1) * .965, 0, .052]);
    icone.scale.setScalar(.735);
    caixa(icone, m.luz, ciano, [0, 0, 0], [.631, .574, .082], .041);
    caixa(icone, m.tinta, '#14393c', [0, 0, .046], [.593, .534, .049]);
    if (!i) {
      const anel: XYZ[] = Array.from({ length: 13 }, (_, j) => [Math.sin(j * Math.PI / 6) * .12 - .03, Math.cos(j * Math.PI / 6) * .12 + .03, .081]);
      fio(icone, m.luz, ciano, anel, .021, 18);
      caixa(icone, m.luz, ciano, [.11, -.112, .083], [.043, .161, .038], .018, [0, 0, .79]);
    } else if (i === 1) {
      caixa(icone, m.luz, ciano, [0, .025, .084], [.351, .226, .041]);
      caixa(icone, m.luz, ciano, [-.089, -.071, .084], [.105, .124, .032], .016, [0, 0, -.56]);
      for (const x of [-.09, 0, .09]) disco(icone, m.tinta, ferro, [x, .021, .11], .022, .01, [giro, 0, 0], 8);
    } else {
      caixa(icone, m.luz, ciano, [0, 0, .084], [.251, .327, .027]);
      for (const y of [-.072, 0, .072]) caixa(icone, m.tinta, ferro, [0, y, .101], [.158, .024, .012]);
    }
  }
}

export async function montar({ m, camera, controles, sinal }: Contexto): Promise<Obra> {
  const vistas = [iluminar('#93b2c7', 4.5, 'frio'), iluminar(ciano, 4.5)];
  for (const [i, vista] of vistas.entries()) {
    const g = grupo(vista);
    nicho(g, m, i ? '#72faff' : '#93a4be', !i, 6.1);
    await intervalo();
    sinal.throwIfAborted();
    (i ? depois : antes)(g, m);
    unir(g);
    await intervalo();
  }
  let atual: Ramo | undefined;
  let cenarios: T.Group[] = [];
  return {
    vistas,
    enquadrar: a => enquadrar(camera, a, [0, 1.33, 0], [6.14, 3.75, 2.52], [.53, 1.86, 10.84]),
    atualizar() {
      if (atual !== controles.ramo) {
        cenarios.forEach(liberar);
        atual = controles.ramo;
        cenarios = vistas.map(vista => {
          const g = grupo(vista);
          ramo(g, m, controles.ramo);
          unir(g);
          return g;
        });
      }
      return false;
    },
  };
}

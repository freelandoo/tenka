import * as T from 'three';
import { CORES, type Ramo } from '../contrato';
import { enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, cobre, disco, ferro, fio, giro, grupo, liberar, marfim, serie, unir, type XYZ } from './modelo';
import { nicho, painel, planta } from './nicho';
import type { Materiais } from './acabamento';
import { sorteio } from './sorteio';

const ciano = CORES.tech.cor;

function ramo(g: T.Group, m: Materiais, tipo: Ramo) {
  for (const s of [-1, 1]) {
    const parede = grupo(g, [s * 1.11, 0, -.834]);
    caixa(parede, m.pedra, '#8d5936', [0, .55, 0], [1.35, .067, .401]);
    if (tipo === 'oficina') {
      caixa(parede, m.metal, '#3d4140', [0, 1.49, -.14], [1.25, 1.68, .095]);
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
      const tubo = '#226266';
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
  for (const [x, z, n] of [[-1.24, .06, 26], [-.99, .643, 18], [1.23, .184, 9]]) {
    for (let i = 0; i < n; i++) {
      caixa(g, m.pedra, ['#efe1ca', '#c5b39e', '#dfd6c4', '#e6e1da'][i % 4],
        [x + r() * .09, .058 + i * .033, z + r() * .034], [.973, .031, .664], .009, [0, r() * .37 - .165, .032 * Math.sin(i * .41)]);
    }
    m.apoiar(g, [x, .043, z], 1.7, 1.43);
  }
  const caderno = grupo(g, [.37, .095, .732], [0, -.29, 0]);
  caixa(caderno, m.tinta, '#683923', [0, 0, 0], [1.17, .097, .621]);
  caixa(caderno, m.pedra, marfim, [0, .054, 0], [1.12, .038, .6]);
  serie(caderno, m.metal, ferro, [.024, .042, .108], Array.from({ length: 13 }, (_, i) => [(i - 6) * .079, .081, -.281]));
  for (let i = 0; i < 4; i++) caixa(caderno, m.tinta, '#79655d', [-.117, .077, -.145 + .108 * i], [.731 - r() * .31, .006, .02]);
  disco(caderno, m.metal, cobre, [.359, .115, .03], .031, .64, [giro, 0, .26]);
  const tel = grupo(g, [-.11, .303, -.005], [.49, -.15, 0]);
  caixa(tel, m.tinta, ferro, [0, 0, 0], [1.022, .823, .279], .079);
  caixa(tel, m.luz, '#f98562', [.1, .189, .151], [.53, .2, .032]);
  serie(tel, m.metal, '#a8a199', [.123, .09, .054], Array.from({ length: 9 }, (_, i) => [(i % 3 - 1) * .176 + .105, -.046 - .121 * Math.floor(i / 3), .157]));
  caixa(tel, m.tinta, '#171717', [-.346, 0, .227], [.217, .916, .225], .09);
  for (const s of [-1, 1]) caixa(tel, m.tinta, '#211e20', [-.346, s * .364, .29], [.301, .263, .29], .091);
  m.apoiar(g, [0, .043, .08], 1.8, 1.3);
}

function depois(g: T.Group, m: Materiais) {
  const tablet = grupo(g, [.666, .741, .282], [-.126, -.15, 0]);
  painel(tablet, m, [0, 0, 0], .952, ciano);
  caixa(tablet, m.metal, '#545052', [0, -.333, -.194], [.722, .724, .067], .02, [.471, 0, 0]);
  m.apoiar(g, [.668, .043, .454], 2.8, 1.34);
  for (let i = 0; i < 3; i++) {
    const y = .105 + i * .191;
    caixa(g, m.metal, '#425155', [-1.1, y, .16], [1.076, .055, .822]);
    caixa(g, m.pedra, marfim, [-1.1, y + .087, .16], [.959, .104, .75]);
    for (const s of [-1, 1]) caixa(g, m.metal, '#455054', [-1.1 + s * .518, y + .061, .16], [.036, .175, .819]);
  }
  m.apoiar(g, [-1.1, .043, .16], 1.88, 1.55);
  planta(g, m, [-1.359, .041, .827], .71);
  const fluxo = grupo(g, [0, 1.886, .224]);
  fio(fluxo, m.luz, ciano, [[-1.19, 0, 0], [-.65, .071, 0], [0, 0, 0], [.592, .071, 0], [1.19, 0, 0], [1.22, -.289, 0], [.889, -.506, .11]], .024);
  for (let i = 0; i < 3; i++) {
    const icone = grupo(fluxo, [(i - 1) * 1.187, 0, .052]);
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
  const vistas = [iluminar('#93b2c7', 3.9, true), iluminar(ciano, 3.9)];
  for (const [i, vista] of vistas.entries()) {
    const g = grupo(vista);
    nicho(g, m, i ? '#72faff' : '#a6b9cd', !i);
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
    enquadrar: a => enquadrar(camera, a, [0, 1.33, 0], [4, 3.74, 2.43], [.58, 2.08, 8.84]),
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

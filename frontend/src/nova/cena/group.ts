import * as T from 'three';
import { CORES, type DivisaoFilha } from '../contrato';
import { aproximar, enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, disco, ferro, fio, giro, grupo, marfim, peca, serie, torno, unir, type XYZ } from './modelo';
import { nicho, painel, planta } from './nicho';
import type { Materiais } from './acabamento';

function notebook(g: T.Group, m: Materiais, cor: string) {
  const pc = grupo(g, [-.45, .105, .42], [0, .1, 0]);
  caixa(pc, m.metal, '#bcb6af', [0, 0, 0], [2.22, .115, 1.2], .047);
  painel(pc, m, [0, .73, -.49], 1.08, cor);
  caixa(pc, m.metal, '#847c76', [0, .061, .316], [.64, .012, .36]);
  const teclas: XYZ[] = [];
  for (let i = 0; i < 13; i++) for (let j = 0; j < 4; j++) teclas.push([(i - 6) * .15, .071, j * .124 - .39]);
  serie(pc, m.tinta, ferro, [.132, .026, .102], teclas);
  const cel = grupo(g, [1.09, .67, .56], [-.18, -.19, -.07]);
  caixa(cel, m.metal, '#171616', [0, 0, 0], [.68, 1.22, .104], .051);
  caixa(cel, m.luz, marfim, [0, 0, .055], [.589, 1.113, .016]);
  caixa(cel, m.tinta, ferro, [0, .49, .068], [.24, .056, .018]);
  disco(cel, m.luz, cor, [0, -.18, .075], .176, .02, [giro, 0, 0], 20);
  fio(cel, m.luz, '#ffffff', [[-.09, -.18, .093], [-.025, -.245, .093], [.098, -.102, .093]], .022, 6);
  for (const y of [.13, .224]) caixa(cel, m.tinta, '#485455', [0, y, .075], [y + .16, .034, .015]);
  fio(g, m.luz, cor, [[.56, .1, .25], [.8, .066, .96], [1.1, .056, .98], [1.12, .11, .65]], .018);
  m.apoiar(g, [-.44, .044, .39], 3.2, 2.1);
  m.apoiar(g, [1.08, .044, .57], 1.27, .96);
  estante(g, m);
}

function estante(g: T.Group, m: Materiais) {
  caixa(g, m.pedra, '#804b32', [0, 1.23, -.8], [3.59, .09, .46]);
  for (let i = 0; i < 8; i++) {
    const h = .37 + .18 * Math.sin(i * 3.6);
    caixa(g, m.pedra, ['#c48f65', '#594333', '#a6794b'][i % 3], [-1.45 + i * .18, 1.28 + h / 2, -.84], [.16, h, .29]);
  }
  planta(g, m, [1.25, 1.28, -.88], .68);
}

function embalagem(g: T.Group, m: Materiais, cor: string) {
  const base = grupo(g, [0, .04, .14]);
  disco(base, m.metal, '#ae8057', [0, .11, 0], 1.01, .21, [0, 0, 0], 36);
  disco(base, m.luz, cor, [0, .13, 0], 1.019, .022, [0, 0, 0], 36);
  m.apoiar(g, [0, .043, .14], 3.5, 2.55);
  const perfil = [[.71, 0], [.77, .06], [.74, .26], [.699, .66], [.668, 1.16], [.707, 1.38], [.725, 1.43], [.71, 1.49], [.725, 1.56], [.715, 1.65], [0, 1.65]];
  for (const lado of [-1, 1]) {
    const geo = torno(perfil, 16, lado < 0 ? -Math.PI : 0, Math.PI);
    const p = geo.attributes.position;
    const cores: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      p.setZ(i, p.getZ(i) * (.54 - .46 * (y / 1.65) ** 4));
      const tinta = new T.Color(y < .18 + x * .83 ? cor : y < .32 + x * .86 ? '#8d1e36' : '#efbe8b');
      cores.push(tinta.r, tinta.g, tinta.b);
    }
    geo.computeVertexNormals();
    if (lado > 0) {
      peca(base, m.pedra, marfim, geo, [0, .224, 0]).geometry.setAttribute('color', new T.Float32BufferAttribute(cores, 3));
    } else {
      const linhas: number[] = [];
      for (let i = 0; i < p.count; i++) {
        for (const j of [i + 1, i + perfil.length]) {
          if (j >= p.count || (j === i + 1 && j % perfil.length === 0)) continue;
          linhas.push(p.getX(i), p.getY(i), p.getZ(i), p.getX(j), p.getY(j), p.getZ(j));
        }
      }
      const rede = new T.BufferGeometry();
      rede.setAttribute('position', new T.Float32BufferAttribute(linhas, 3));
      rede.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(linhas.length).fill(.91), 3));
      const malha = new T.LineSegments(rede, m.luz);
      malha.position.y = .224;
      base.add(malha);
      geo.dispose();
    }
  }
  fio(base, m.luz, '#ff9087', [[0, .23, .404], [0, 1, .373], [0, 1.6, .236], [0, 1.87, .065]], .014);
  for (const s of [-1, 1]) for (let j = 0; j < 3; j++)
    caixa(g, m.pedra, ['#f2d3a7', cor, '#51162a'][j], [1.31 * s, .62 + j * .49, -.98], [.48, .41, .08], .039);
  const leque = grupo(g, [1.22, .064, .81]);
  for (let i = 0; i < 4; i++) {
    const tira = grupo(leque, [0, .019 * i, 0], [0, -.72 + .44 * i, 0]);
    caixa(tira, m.pedra, [ferro, cor, '#e38763', marfim][i], [0, 0, -.27], [.19, .018, .59]);
  }
}

function realidade(g: T.Group, m: Materiais, cor: string) {
  const monitor = grupo(g, [0, 1.39, -.7]);
  caixa(monitor, m.metal, ferro, [0, 0, 0], [3.08, 1.65, .15], .07);
  caixa(monitor, m.tinta, '#23313a', [0, 0, .081], [2.94, 1.51, .024]);
  for (let i = 0; i < 6; i++) {
    const h = .13 + ((i * 7) % 5) * .092;
    caixa(monitor, m.pedra, '#875839', [-1.22 + .477 * i, .71 - h / 2, .111], [.42, h, .045]);
  }
  for (const s of [-1, 1])
    fio(monitor, m.luz, cor, [[s * .98, -.733, .14], [s * .52, -.44, .14], [.5 + s * .35, -.06, .14], [.44 + s * .14, .26, .14]], .019);
  caixa(monitor, m.tinta, '#ffa339', [-.17, -.31, .19], [.43, .36, .125]);
  caixa(monitor, m.tinta, ferro, [-.17, -.1, .19], [.34, .21, .12]);
  for (const x of [-.36, .023]) disco(monitor, m.metal, ferro, [x, -.51, .24], .107, .07, [giro, 0, 0]);
  const vr = grupo(g, [-.68, .48, .45], [0, .18, 0]);
  fio(vr, m.tinta, '#25211f', [[-.71, 0, 0], [-.64, .22, -.69], [0, .33, -.91], [.64, .22, -.69], [.71, 0, 0]], .109);
  fio(vr, m.tinta, ferro, [[0, .24, .13], [0, .62, -.37], [0, .32, -.88]], .081);
  // Visor convexo, com rebaixo para o nariz.
  const forma = new T.Shape();
  forma.moveTo(-.71, .1);
  forma.bezierCurveTo(-.7, .44, .69, .44, .71, .1);
  forma.bezierCurveTo(.76, -.55, .32, -.38, .12, -.26);
  forma.quadraticCurveTo(0, -.18, -.12, -.26);
  forma.bezierCurveTo(-.32, -.38, -.76, -.55, -.71, .1);
  for (const [i, mat] of [m.tinta, m.luz, m.metal].entries()) {
    const geo = new T.ExtrudeGeometry(forma, { depth: i === 0 ? .32 : .04, bevelThickness: .04, bevelSize: .032, bevelSegments: 2, curveSegments: 6 });
    peca(vr, mat, [marfim, cor, '#242226'][i], geo, [0, 0, [-.19, .145, .194][i]]).scale.setScalar(1 - .045 * i);
  }
  const pad = grupo(g, [1.04, .342, .65], [.59, -.16, 0]);
  caixa(pad, m.tinta, ferro, [0, 0, 0], [.96, .36, .3], .14);
  for (const s of [-1, 1]) {
    caixa(pad, m.tinta, '#29292b', [s * .44, -.093, 0], [.31, .61, .328], .151, [0, 0, s * .37]);
    disco(pad, m.metal, '#171519', [s * .18, .043, .196], .09, .095, [giro, 0, 0]);
    for (let j = 0; j < 3; j++) disco(pad, m.tinta, [cor, marfim, '#af9c90'][j], [s * (.336 + .065 * j), .082 - .091 * (j % 2), .182], .034, .046, [giro, 0, 0], 8);
  }
  m.apoiar(g, [-.69, .043, .48], 2.56, 1.7);
  m.apoiar(g, [1.03, .043, .65], 1.9, 1.24);
}

export async function montar({ m, canvas, sinal, camera, controles, aoEvento, reduzirMovimento }: Contexto): Promise<Obra> {
  const cena = iluminar('#ffc28a', 7);
  const divisoes: DivisaoFilha[] = ['tech', 'studios', 'games'];
  const modulos: T.Group[] = [];
  const luzes: T.PointLight[] = [];
  for (const [i, div] of divisoes.entries()) {
    const g = grupo(cena, [(i - 1) * 4.035, 0, 0]);
    const cor = CORES[div].cor;
    nicho(g, m, cor);
    if (i === 0) planta(g, m, [-1.57, 3.18, .674], .88);
    await intervalo();
    sinal.throwIfAborted();
    [notebook, embalagem, realidade][i](g, m, cor);
    unir(g);
    const luz = new T.PointLight(cor, 1.1, 3.7);
    luz.position.set(1.26, 1.68, -.49);
    g.add(luz);
    modulos.push(g);
    luzes.push(luz);
    await intervalo();
  }
  const raio = new T.Raycaster(), ponteiro = new T.Vector2();
  const limites = modulos.map(() => new T.Box3());
  const ponto = new T.Vector3();
  function alvo(e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    ponteiro.set((e.clientX - r.left) * 2 / r.width - 1, 1 - (e.clientY - r.top) * 2 / r.height);
    raio.setFromCamera(ponteiro, camera);
    let menor = Infinity, divisao: DivisaoFilha | null = null;
    limites.forEach((b, i) => {
      if (!raio.ray.intersectBox(b, ponto)) return;
      const dist = ponto.distanceTo(camera.position);
      if (dist < menor) { menor = dist; divisao = divisoes[i]; }
    });
    return divisao;
  }
  let sobre: DivisaoFilha | null = null;
  function apontar(divisao: DivisaoFilha | null) {
    if (sobre === divisao) return;
    sobre = divisao;
    canvas.style.cursor = divisao ? 'pointer' : '';
    aoEvento({ tipo: 'foco', divisao });
  }
  const opts = { signal: sinal };
  canvas.addEventListener('pointermove', e => apontar(alvo(e)), opts);
  canvas.addEventListener('pointerleave', () => apontar(null), opts);
  canvas.addEventListener('pointercancel', () => apontar(null), opts);
  canvas.addEventListener('click', e => {
    const divisao = alvo(e);
    if (divisao) aoEvento({ tipo: 'escolha', divisao });
  }, opts);
  return {
    vistas: [cena],
    enquadrar: a => enquadrar(camera, a, [-.095, 1.65, .28], [12.49, 4.45, 3.07], [.36, a < 1.6 ? 5.3 : 3.2, 20]),
    atualizar(dt) {
      let continua = false;
      modulos.forEach((g, i) => {
        const alvo = controles.foco === divisoes[i] ? 1 : 0;
        const t = aproximar(g.position.z / .58, alvo, dt, reduzirMovimento);
        g.position.z = .58 * t;
        luzes[i].intensity = 1.12 + 5 * t;
        limites[i].setFromCenterAndSize(new T.Vector3(g.position.x, 1.34, g.position.z), new T.Vector3(3.98, 3.72, 2.42));
        if (t !== alvo) continua = true;
      });
      return continua;
    },
  };
}

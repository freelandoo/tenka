import * as T from 'three';
import { CORES, type DivisaoFilha } from '../contrato';
import { aproximar, enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, disco, ferro, fio, giro, grupo, marfim, peca, serie, torno, unir, type XYZ } from './modelo';
import { nicho, painel, planta } from './nicho';
import { desenho, imprimir } from './frasco';
import { galpao } from './galpao';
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

function embalagem(g: T.Group, m: Materiais, cor: string, rotulo: T.Material) {
  const base = grupo(g, [0, .04, .14]);
  disco(base, m.metal, '#ae8057', [0, .11, 0], 1.01, .21, [0, 0, 0], 36);
  disco(base, m.luz, cor, [0, .13, 0], 1.019, .022, [0, 0, 0], 36);
  m.apoiar(g, [0, .043, .14], 3.5, 2.55);
  const d = desenho(4);
  const escala = 1.92 / (d.h + d.tampa);
  const produto = grupo(base, [0, .221, 0]);
  produto.scale.setScalar(escala);
  const corpo = torno(d.perfil, 28, 0, Math.PI);
  const { position, uv } = corpo.attributes;
  for (let i = 0; i < position.count; i++)uv.setXY(i, .5 + .5 * uv.getX(i), position.getY(i) / d.h);
  peca(produto, rotulo, '#ffffff', corpo, [0, 0, 0]);
  const b = d.bocal * 1.105;
  const tampa = [[0, d.h], [b * .96, d.h], [b, d.h + .035], [b, d.h + d.tampa - .036], [b * .95, d.h + d.tampa], [0, d.h + d.tampa]];
  peca(produto, m.tinta, cor, torno(tampa, 28, 0, Math.PI), [0, 0, 0]);
  const linhas: number[] = [];
  const contorno = [...d.perfil.slice(1, -1), ...tampa.slice(1, -1)];
  function ponto(r: number, y: number, ang: number): XYZ {
    return [r * Math.sin(ang), y, r * Math.cos(ang)];
  }
  for (let j = 0; j <= 14; j++) {
    const ang = -Math.PI * j / 14;
    for (let i = 1; i < contorno.length; i++) {
      const [ra, ya] = contorno[i - 1], [rb, yb] = contorno[i];
      linhas.push(...ponto(ra, ya, ang), ...ponto(rb, yb, ang));
    }
  }
  const aneis = contorno.filter((_, i) => i % 2 === 0);
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    aneis.push([T.MathUtils.lerp(d.perfil[4][0], d.perfil[5][0], t), T.MathUtils.lerp(.19, d.perfil[5][1], t)]);
  }
  for (const [r, y] of aneis) for (let j = 0; j < 24; j++)
    linhas.push(...ponto(r, y, -j * Math.PI / 24), ...ponto(r, y, -(j + 1) * Math.PI / 24));
  const rede = new T.BufferGeometry();
  rede.setAttribute('position', new T.Float32BufferAttribute(linhas, 3));
  rede.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(linhas.length).fill(.79), 3));
  produto.add(new T.LineSegments(rede, m.luz));
  fio(produto, m.luz, '#ff7664', contorno.map(([r, y]) => [0, y, r + .01]), .018, 34);
  for (const s of [-1, 1]) for (let j = 0; j < 3; j++)
    caixa(g, m.pedra, ['#f2d3a7', cor, '#51162a'][j], [1.31 * s, .62 + j * .49, -.98], [.48, .41, .08], .039);
  const leque = grupo(g, [1.22, .064, .81]);
  for (let i = 0; i < 4; i++) {
    const tira = grupo(leque, [0, .019 * i, 0], [0, -.72 + .44 * i, 0]);
    caixa(tira, m.pedra, [ferro, cor, '#e38763', marfim][i], [0, 0, -.27], [.19, .018, .59]);
  }
}

function realidade(g: T.Group, m: Materiais, cor: string) {
  const monitor = grupo(g, [0, 1.396, -.76]);
  caixa(monitor, m.metal, ferro, [0, 0, 0], [3.18, 1.722, .15], .061);
  caixa(monitor, m.tinta, '#212730', [0, 0, .081], [3.05, 1.6, .024]);
  // Diorama em relevo dentro da tela, com as rotas e as estantes da planta jogável.
  const mapa = grupo(monitor, [0, -.041, .122], [1.545, 0, 0]);
  mapa.scale.set(.29, .162, .195);
  const planta = galpao(7);
  caixa(mapa, m.tinta, '#655d54', [0, -.05, 0], [10, .09, 7.2]);
  for (const x of [-3, 0, 3]) {
    for (const s of [-1, 1]) caixa(mapa, m.luz, '#bba785', [x + s * .84, .018, 0], [.038, .025, 7]);
    caixa(mapa, m.metal, '#545967', [x, .56, -3.36], [2.7, 1.12, .22]);
    caixa(mapa, m.luz, cor, [x, 1.16, -3.23], [2.59, .067, .093]);
  }
  for (const o of planta.obstaculos) {
    if (o.estante) {
      for (let i = 0; i < 3; i++) {
        caixa(mapa, m.pedra, '#a27649', [o.x, .5, o.z + i - .99], [.74, .956, .82]);
      }
      for (const lado of [-1, 1]) caixa(mapa, m.luz, cor, [o.x + lado * .387, 1, o.z], [.06, .086, 2.89]);
    } else caixa(mapa, m.pedra, '#b58966', [o.x, .39, o.z], [o.w, .78, o.d]);
  }
  for (const { x, z } of planta.zonas) for (const lado of [-1, 1]) {
    caixa(mapa, m.luz, '#ff8929', [x + .65 * lado, .061, z], [.086, .054, 1.38]);
    caixa(mapa, m.luz, '#ff8929', [x, .061, z + .65 * lado], [1.38, .054, .086]);
  }
  for (const { x, z } of planta.caixas) caixa(mapa, m.pedra, '#f2b066', [x, .39, z], [.72, .78, .72]);
  const carro = grupo(mapa, [.24, .048, .03], [0, -.46, 0]);
  caixa(carro, m.luz, '#fc9a17', [0, .39, 0], [1.05, .554, 1.44]);
  for (const s of [-1, 1]) {
    for (const z of [-.43, .43]) disco(carro, m.tinta, ferro, [s * .517, .224, z], .226, .209, [0, 0, giro]);
    caixa(carro, m.tinta, ferro, [s * .341, .91, .621], [.088, 1.57, .105]);
    caixa(carro, m.metal, '#9fa7a8', [s * .274, .093, 1], [.092, .069, .755]);
  }
  caixa(carro, m.tinta, '#252429', [0, 1.181, -.147], [.979, .163, .841]);

  const vr = grupo(g, [-.679, .48, .593], [-.1, -.29, -.052]);
  // Coques superelípticas contínuas, com concavidade nasal e bordas voltadas para trás.
  function casco(mat: T.Material, cor: string, offset: number, w: number, h: number, d: number) {
    const geo = new T.SphereGeometry(1, 32, 18);
    const p = geo.attributes.position;
    const suave = (v: number, pot: number) => Math.sign(v) * Math.abs(v) ** pot;
    for (let i = 0; i < p.count; i++) {
      const x = suave(p.getX(i), .68), y = suave(p.getY(i), .69);
      const nariz = .14 * Math.exp(-x * x * 19) * Math.max(-y, 0) ** 3;
      p.setXYZ(i, w * x, h * y + nariz, d * suave(p.getZ(i), .6) - .184 * x * x);
    }
    geo.computeVertexNormals();
    peca(vr, mat, cor, geo, [0, 0, offset]);
  }
  casco(m.pedra, '#352e2b', -.13, .751, .379, .229);
  casco(m.tinta, '#e3d8c5', .024, .812, .436, .254);
  casco(m.luz, cor, .15, .787, .412, .172);
  casco(m.metal, '#474147', .188, .779, .403, .185);
  for (const lado of [-1, 1]) {
    caixa(vr, m.tinta, '#d6c8b6', [lado * .759, .039, -.27], [.126, .181, .493], .054, [.19, 0, 0]);
    disco(vr, m.metal, '#83756b', [lado * .827, .039, -.189], .087, .032, [0, 0, giro]);
  }
  const alca = torno([[.695, -.095], [.74, -.086], [.747, .085], [.695, .095], [.695, -.095]], 34, giro, Math.PI);
  alca.scale(1, 1, .94);
  peca(vr, m.pedra, '#342e29', alca, [0, .098, -.39], [.365, 0, 0]);
  const arco = torno([[.476, -.094], [.511, -.09], [.518, .09], [.476, .094], [.476, -.094]], 30, -Math.PI, Math.PI);
  peca(vr, m.pedra, ferro, arco, [0, .225, -.504], [0, 0, -giro]);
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

export async function montar({ m, nivel, canvas, sinal, camera, controles, aoEvento, reduzirMovimento }: Contexto): Promise<Obra> {
  const cena = iluminar('#ffc28a', 7);
  const divisoes: DivisaoFilha[] = ['tech', 'studios', 'games'];
  const arte = imprimir(desenho(4), { baixo: 256, medio: 512, alto: 1024 }[nivel]);
  const rotulo = m.tinta.clone();
  rotulo.map = arte;
  const modulos: T.Group[] = [];
  const luzes: T.PointLight[] = [];
  for (const [i, div] of divisoes.entries()) {
    const g = grupo(cena, [(i - 1) * 4.035, 0, 0]);
    const cor = CORES[div].cor;
    nicho(g, m, cor);
    if (i === 0) planta(g, m, [-1.57, 3.18, .674], .88);
    await intervalo();
    sinal.throwIfAborted();
    [notebook, embalagem, realidade][i](g, m, cor, rotulo);
    unir(g);
    const luz = new T.PointLight(cor, 1.1, 3.7);
    luz.position.set(.76, 1.74, -.45);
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
    destruir() { rotulo.dispose(); arte.dispose(); },
    enquadrar: a => enquadrar(camera, a, [-.095, 1.708, .422], [12.52, 4.61, 3.57], [.36, a < 1.6 ? 5.3 : 3.2, 20]),
    atualizar(dt) {
      let continua = false;
      modulos.forEach((g, i) => {
        const alvo = controles.foco === divisoes[i] ? 1 : 0;
        const t = aproximar(g.position.z / .92, alvo, dt, reduzirMovimento);
        g.position.z = .92 * t;
        g.position.y = .071 * t;
        g.scale.setScalar(1 + .025 * t);
        luzes[i].intensity = (controles.foco ? .12 : .63) + 7.85 * t;
        limites[i].setFromCenterAndSize(new T.Vector3(g.position.x, 1.34, g.position.z), new T.Vector3(3.98, 3.72, 2.42));
        if (t !== alvo) continua = true;
      });
      return continua;
    },
  };
}

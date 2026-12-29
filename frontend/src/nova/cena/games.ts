import * as T from 'three';
import { CORES } from '../contrato';
import type { Materiais } from './acabamento';
import { galpao, partida, type Planta } from './galpao';
import { aproximar, enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, disco, ferro, giro, grupo, liberar, marfim, serie, unir, type XYZ } from './modelo';
import { superficie } from './superficies';
import { sorteio } from './sorteio';

const laranja = CORES.games.cor;
const aco = '#53616a', ouro = '#ffc066', borracha = '#1b1a1a';

function estrutura(g: T.Group, m: Materiais) {
  caixa(g, m.metal, '#363233', [0, -.27, 0], [10.32, .51, 7.52], .118);
  caixa(g, m.rocha, '#504c4a', [0, -.076, 0], [10.25, .14, 7.45], .046);
  const piso = new T.Color('#48494b'), lampada = new T.Color('#f5ad69');
  const pisoGeo = superficie(g, m.rocha, [0, -.003, 0], 10.18, 7.38, true, 64, 44, (x, z) => {
    let intensidade = 0;
    for (const centro of [-3, 0, 3]) {
      const dx = (x - centro) ** 2;
      intensidade += Math.exp(-dx * .85 - (z + 2.81) ** 2 * .71) * .94;
      intensidade += Math.exp(-dx * .91 - (z - 2.23) ** 2 * 1.04) * .63;
    }
    return lampada.clone().multiplyScalar(intensidade).add(piso);
  });
  const uv = pisoGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++)uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 2);
  caixa(g, m.luz, laranja, [0, -.15, 3.761], [9.74, .031, .025]);
  m.apoiar(g, [0, -.537, 0], 14.4, 10.1);
  const juntas: XYZ[] = [], marcas: XYZ[] = [];
  for (let j = -3; j <= 3; j++) juntas.push([j * 1.5, .002, 0]);
  serie(g, m.tinta, '#554f4a', [.013, .006, 7.27], juntas);
  for (let j = -2; j <= 2; j++) caixa(g, m.tinta, '#504d4c', [0, .002, j * 1.6], [10.11, .005, .012]);
  for (const s of [-1, 1]) {
    for (const x of [-3, 0, 3]) {
      caixa(g, m.tinta, ouro, [x + s * .76, .008, 0], [.057, .009, 6.98]);
    }
    for (let i = 0; i < 14; i++) marcas.push([(i - 6.5) * .55, .015, s * .701]);
    caixa(g, m.metal, aco, [s * 5.03, .13, 0], [.12, .26, 7.39]);
  }
  serie(g, m.tinta, marfim, [.309, .012, .045], marcas);
  const parede = grupo(g, [0, 0, -3.64]);
  caixa(parede, m.pedra, '#574e48', [0, 1.27, 0], [10.18, 2.61, .145]);
  serie(parede, m.metal, '#77695b', [.066, 2.42, .058], Array.from({ length: 33 }, (_, i) => [(i - 16) * .303, 1.24, .082]));
  for (const x of [-4.86, -1.65, 1.65, 4.86]) {
    caixa(parede, m.metal, '#474342', [x, 1.36, .156], [.236, 2.74, .287]);
    caixa(parede, m.tinta, laranja, [x, .31, .18], [.279, .602, .334]);
    for (let i = 0; i < 3; i++) caixa(parede, m.tinta, ferro, [x, .121 + .186 * i, .351], [.27, .073, .012], .006, [0, 0, .32]);
  }
  for (const x of [-3.24, 0, 3.24]) {
    caixa(parede, m.metal, ferro, [x, 1.07, .122], [2.58, 2.133, .112]);
    serie(parede, m.metal, '#736e69', [2.36, .117, .052], Array.from({ length: 14 }, (_, i) => [x, .118 + i * .143, .191]));
    caixa(parede, m.tinta, laranja, [x, 2.142, .19], [2.643, .146, .268]);
    caixa(parede, m.luz, '#ffda91', [x, 2.059, .32], [1.88, .041, .064]);
    for (const s of [-1, 1]) caixa(parede, m.metal, '#332e29', [x + s * 1.223, .998, .21], [.119, 2, .119]);
  }
  for (const y of [2.36, 2.52]) disco(parede, m.metal, '#ad7351', [0, y, .158], .06, 9.962, [0, 0, giro]);
  for (const x of [-3, 0, 3]) {
    const luz = new T.PointLight('#ff9d53', 3.1, 3.95);
    luz.position.set(x, 1.94, -3.12);
    g.add(luz);
  }
}

function deposito(g: T.Group, m: Materiais, p: Planta, semente: number) {
  const r = sorteio(semente + 301);
  const montantes: XYZ[] = [], longarinas: XYZ[] = [], produtos: XYZ[] = [], fitas: XYZ[] = [];
  for (const o of p.obstaculos) {
    const { x, z, w, d } = o;
    if (o.estante) {
      for (const s of [-1, 1]) for (const t of [-1, 0, 1]) montantes.push([x + s * .37, 1.034, z + t * 1.405]);
      for (let i = 0; i < 3; i++) {
        const y = .16 + i * .73;
        caixa(g, m.metal, '#51565c', [x, y, z], [w, .066, d]);
        for (const s of [-1, 1]) longarinas.push([x + s * .401, y, z]);
        for (let j = -2; j <= 2; j++) {
          if (r() < .18) continue;
          produtos.push([x, y + .299, z + j * .539]);
          fitas.push([x, y + .299, z + j * .539]);
        }
      }
      for (const s of [-1, 1]) {
        caixa(g, m.metal, aco, [x, 1.046, z + s * 1.382], [.084, 2.07, .074], .015, [0, 0, s * .346]);
      }
    } else {
      const h = .38 + Math.floor(r() * 3) * .185;
      caixa(g, m.pedra, '#936338', [x, .066, z], [w, .132, d]);
      caixa(g, m.pedra, '#c99661', [x, .153 + h / 2, z], [w - .044, h, d - .055]);
      for (const s of [-1, 1]) caixa(g, m.tinta, '#694932', [x + s * .218, .153 + h / 2, z], [.048, h + .012, d - .046]);
      caixa(g, m.tinta, marfim, [x, .139 + h * .62, z + d / 2 - .024], [.235, .163, .014]);
    }
    m.apoiar(g, [x, .009, z], w * 2.28, d * 1.64);
  }
  serie(g, m.metal, aco, [.104, 2.071, .104], montantes);
  serie(g, m.tinta, laranja, [.066, .115, 2.926], longarinas);
  const lotes = serie(g, m.pedra, '#b87e4c', [.653, .519, .49], produtos, .023);
  produtos.forEach((_, i) => lotes.setColorAt(i, new T.Color(['#c08b55', '#98704a', '#c59973', '#967d65'][Math.floor(r() * 4)])));
  serie(g, m.tinta, '#e6be89', [.661, .526, .085], fitas);
}


function carga(pai: T.Object3D, m: Materiais, pos: XYZ) {
  const g = grupo(pai, pos);
  caixa(g, m.pedra, '#df9d53', [0, .349, 0], [.582, .564, .582], .034);
  caixa(g, m.tinta, '#ffca75', [0, .349, 0], [.125, .577, .592], .007);
  for (const s of [-1, 1]) {
    caixa(g, m.pedra, '#b67d49', [s * .183, .041, 0], [.138, .082, .63]);
    caixa(g, m.luz, laranja, [s * .219, .35, 0], [.04, .572, .598], .008);
  }
  caixa(g, m.tinta, marfim, [0, .397, .304], [.21, .139, .013]);
  m.apoiar(g, [0, .018, 0], 1.23, 1.27);
  unir(g);
  g.traverse(o => o.castShadow = false);
  return g;
}

function empilhadeira(pai: T.Object3D, m: Materiais) {
  const g = grupo(pai);
  caixa(g, m.metal, ferro, [0, .186, -.063], [.626, .206, .786], .068);
  caixa(g, m.tinta, '#ff990c', [0, .318, -.151], [.721, .273, .72], .087);
  caixa(g, m.tinta, laranja, [0, .466, -.37], [.694, .176, .315], .056);
  for (let j = 0; j < 3; j++) caixa(g, m.tinta, borracha, [0, .275 + .062 * j, -.513], [.47, .031, .02]);
  caixa(g, m.tinta, borracha, [0, .498, -.08], [.353, .125, .299], .051);
  caixa(g, m.tinta, ferro, [0, .607, -.201], [.35, .293, .099], .046, [-.18, 0, 0]);
  for (const s of [-1, 1]) {
    for (const z of [-.313, .211]) {
      disco(g, m.tinta, borracha, [s * .334, .158, z], .157, .137, [0, 0, giro], 16);
      disco(g, m.metal, '#aba292', [s * .412, .158, z], .082, .024, [0, 0, giro]);
      disco(g, m.tinta, laranja, [s * .431, .158, z], .043, .018, [0, 0, giro]);
      caixa(g, m.metal, ferro, [s * .281, .721, z], [.048, .69, .053]);
    }
    caixa(g, m.metal, '#414348', [s * .221, .541, .343], [.081, 1.027, .086]);
    caixa(g, m.metal, '#b6b0a1', [s * .172, .506, .384], [.032, .868, .041]);
    caixa(g, m.metal, '#706a62', [s * .121, .108, .5], [.069, .06, .404]);
    caixa(g, m.luz, '#fff7cb', [s * .247, .945, .26], [.089, .067, .063]);
  }
  caixa(g, m.metal, ferro, [0, 1.044, -.041], [.719, .079, .738]);
  caixa(g, m.tinta, '#ffa414', [0, 1.094, -.054], [.681, .051, .708]);
  disco(g, m.luz, '#ff7023', [.19, 1.17, -.226], .07, .118);
  m.apoiar(g, [0, .027, 0], 1.54, 2);
  unir(g);
  g.traverse(o => o.castShadow = false);
  return g;
}


function rodada(cena: T.Scene, m: Materiais, semente: number) {
  const raiz = grupo(cena);
  const planta = galpao(semente);
  const jogo = partida(planta);
  const estatico = grupo(raiz);
  deposito(estatico, m, planta, semente);
  for (const { x, z } of planta.zonas) {
    caixa(estatico, m.tinta, '#975730', [x, .019, z], [1.255, .026, 1.256]);
    for (const s of [-1, 1]) {
      caixa(estatico, m.luz, '#ffa12b', [x + s * .625, .04, z], [.064, .035, 1.32]);
      caixa(estatico, m.luz, '#ffa12b', [x, .04, z + s * .625], [1.32, .035, .064]);
      caixa(estatico, m.luz, '#ffcc81', [x + s * .136, .046, z], [.342, .028, .062], .01, [0, -s * .55, 0]);
    }
  }
  unir(estatico);
  const veiculo = empilhadeira(raiz, m);
  const caixas = planta.caixas.map(p => carga(raiz, m, [p.x, 0, p.z]));
  const entregues = planta.zonas.map(p => carga(raiz, m, [p.x, .044, p.z]));
  const carregada = carga(veiculo, m, [0, .118, .582]);
  carregada.scale.setScalar(.799);
  function posicionar() {
    veiculo.position.set(jogo.pos.x, 0, jogo.pos.z);
    veiculo.rotation.y = jogo.angulo;
    carregada.visible = jogo.carga >= 0;
    caixas.forEach((c, i) => c.visible = !jogo.retiradas.has(i));
    entregues.forEach((c, i) => c.visible = jogo.entregas.has(i));
  }
  posicionar();
  // A carga pode ir para qualquer doca. Fixar a mais próxima na coleta evita
  // que o alvo mude a cada curva da empilhadeira.
  function proximaZona() {
    const { pos, entregas } = jogo;
    let menor = Infinity, alvo = pos;
    planta.zonas.forEach((zona, i) => {
      const distancia = Math.hypot(pos.x - zona.x, pos.z - zona.z);
      if (!entregas.has(i) && distancia < menor) { menor = distancia; alvo = zona; }
    });
    return alvo;
  }
  return { jogo, posicionar, raiz, proximaZona };
}

export async function montar({ m, camera, controles, reduzirMovimento, aoEvento }: Contexto): Promise<Obra> {
  const cena = iluminar(laranja, 7.8, 'galpao');
  const base = grupo(cena);
  estrutura(base, m);
  unir(base);
  await intervalo();
  let seed = controles.semente;
  let atual = rodada(cena, m, seed);
  let jogando = controles.jogando, t = Number(jogando);
  const foco = new T.Vector3(0, .55, 0);
  let alvo = atual.proximaZona();
  return {
    vistas: [cena],
    enquadrar(a) {
      const olho: XYZ = [6.7 - 2.95 * t + foco.x * .54 * t, 8.8 + 3.45 * t, 13.5 + foco.z * .53 * t];
      enquadrar(camera, a, [0, 1.094, 0], [10.37, 3.32, 7.61], olho, undefined, foco, t);
    },
    atualizar(dt) {
      if (controles.semente !== seed || (controles.jogando && !jogando && atual.jogo.entregas.size === 3)) {
        liberar(atual.raiz);
        seed = controles.semente;
        atual = rodada(cena, m, seed);
        alvo = atual.proximaZona();
        aoEvento({ tipo: 'placar', entregues: 0, total: 3 });
      }
      jogando = controles.jogando;
      t = aproximar(t, Number(jogando), dt, reduzirMovimento);
      const { x, y } = controles.comando;
      const { jogo, posicionar } = atual;
      const antes = jogo.entregas.size;
      const carga = jogo.carga;
      const moveu = jogando && jogo.mover(x, y, dt);
      if (moveu) posicionar();
      if (jogo.entregas.size !== antes) aoEvento({ tipo: 'placar', entregues: jogo.entregas.size, total: 3 });
      if (carga !== jogo.carga) alvo = atual.proximaZona();
      const peso = jogo.carga < 0 ? 0 : .35;
      const xAlvo = jogando ? T.MathUtils.lerp(jogo.pos.x, alvo.x, peso) : 0;
      const zAlvo = jogando ? T.MathUtils.lerp(jogo.pos.z, alvo.z, peso) : 0;
      foco.x = aproximar(foco.x, xAlvo, dt * .47, reduzirMovimento);
      foco.z = aproximar(foco.z, zAlvo, dt * .47, reduzirMovimento);
      return t !== Number(jogando) || moveu || foco.x !== xAlvo || foco.z !== zAlvo;
    },
  };
}

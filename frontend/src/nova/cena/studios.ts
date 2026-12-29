import * as T from 'three';
import { CORES } from '../contrato';
import { enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, disco, grupo, liberar, peca, torno, unir, type XYZ } from './modelo';
import { sorteio } from './sorteio';

const vermelho = CORES.studios.cor;

export function desenho(semente: number) {
  const r = sorteio(semente);
  // Famílias acopladas: corpo baixo pede ombro mais amplo e tampa curta.
  const familia = Math.floor(r() * 3);
  const raio = [.86, .72, .79][familia] + r() * .064;
  const h = [2.43, 2.94, 2.69][familia] + r() * .2;
  const bocal = raio * ([.56, .37, .46][familia] + r() * .071);
  const ombro = h * ([.58, .67, .51][familia] + r() * .056);
  const tampa = h * (.154 + r() * .053);
  const base = raio * (.81 + r() * .16);
  const perfil = [[0, 0], [base * .88, 0], [base * .955, .022], [base, .087], [base * 1.012, .19],
  [raio * .996, ombro * .78], [raio, ombro]];
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    const f = t * t * (3 - 2 * t);
    perfil.push([raio + (bocal - raio) * f, ombro + t * (h - ombro - .091)]);
  }
  perfil.push([bocal, h], [0, h]);
  const paletas = [
    ['#f0caa0', '#511d32', '#be6443'], ['#ebdfc9', '#273c46', '#d58a71'],
    ['#f1a676', '#592437', '#ffe4bf'], ['#fae0b7', '#361d23', '#c17258'],
  ];
  return {
    perfil, raio, bocal, h, tampa, caixaH: h + tampa + .13, caixaW: raio * 2 + .24,
    cores: paletas[Math.floor(r() * paletas.length)], fase: r(), estampa: Math.floor(r() * 3)
  };
}
type Design = ReturnType<typeof desenho>;

function imprimir(d: Design, lado: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = lado;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(lado, lado);
  const [papel, vinho, terracota] = d.cores;
  ctx.fillStyle = papel;
  ctx.fillRect(0, 0, 1, 1);
  const circulo = (x: number, y: number, r: number, cor: string) => {
    ctx.fillStyle = cor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const f = d.fase;
  if (d.estampa === 0) {
    circulo(.92, .018, .365, vinho);
    circulo(-.031, .533, .395, terracota);
    for (const [i, cor] of [vermelho, papel, vinho, terracota].entries()) {
      const y = .57 + i * .167;
      ctx.beginPath();
      ctx.moveTo(-.1, y + .2);
      ctx.bezierCurveTo(.382, y + .246, .52, y - .34 * f, 1.1, y - .254);
      ctx.lineTo(1.1, 1.4); ctx.lineTo(-.1, 1.4); ctx.closePath();
      ctx.fillStyle = cor; ctx.fill();
    }
  } else if (d.estampa === 1) {
    circulo(.218 + f * .16, .21, .134, vermelho);
    for (const [i, cor] of [vinho, terracota, papel, vermelho].entries()) {
      const x = .54 + .058 * i, y = .8 + i * .062;
      circulo(x, y, .465 - .048 * i, cor);
      ctx.fillStyle = cor;
      ctx.fillRect(x - .465 + .048 * i, y, .93 - .096 * i, 1);
    }
  } else {
    ctx.translate(.5, .5);
    ctx.rotate(-.35 - .46 * f);
    for (const [i, cor] of [vinho, vermelho, terracota, vinho].entries()) {
      ctx.fillStyle = cor;
      ctx.beginPath();
      ctx.roundRect(-.95 + i * .19, -.409 + i * .248, 1.5, .211, .105);
      ctx.fill();
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function construir(ctx: Contexto, cena: T.Scene) {
  const { m, controles, nivel } = ctx;
  const d = desenho(controles.semente);
  const { perfil, h, tampa, bocal, raio, caixaH, caixaW, cores } = d;
  const x = -1.02, z = .42, cx = 1.02, cz = -.55, prof = caixaW * .79;
  const raiz = grupo(cena);
  const arte = imprimir(d, { baixo: 256, medio: 512, alto: 1024 }[nivel]);
  const impresso = m.pedra.clone();
  impresso.map = arte;
  impresso.roughness = .8;
  const esmalte = m.tinta.clone(), aro = m.metal.clone(), barro = m.pedra.clone();
  const grafite = new T.LineBasicMaterial({ color: '#532f23', transparent: true, opacity: .84 });
  const arame = new T.LineBasicMaterial({ color: '#674638', transparent: true, opacity: .72 });
  const materiais = [impresso, esmalte, aro, barro, grafite, arame];
  const fases = [grupo(raiz), grupo(raiz), grupo(raiz)];
  const [esboco, forma, final] = fases;
  const limiteA = new T.Plane(new T.Vector3(1, 0, 0));
  const limiteB = new T.Plane(new T.Vector3(-1, 0, 0));
  const limiteC = new T.Plane(new T.Vector3(1, 0, 0));
  const limiteD = new T.Plane(new T.Vector3(-1, 0, 0));
  grafite.clippingPlanes = [limiteA];
  barro.clippingPlanes = arame.clippingPlanes = [limiteB, limiteC];
  impresso.clippingPlanes = esmalte.clippingPlanes = aro.clippingPlanes = [limiteD];
  const lados = { baixo: 36, medio: 56, alto: 80 }[nivel];
  for (const grupoAtual of [forma, final]) {
    const pronto = grupoAtual === final;
    const corpo = torno(perfil, lados, -Math.PI);
    const { position, uv } = corpo.attributes;
    for (let i = 0; i < position.count; i++) uv.setY(i, position.getY(i) / h);
    peca(grupoAtual, pronto ? impresso : barro, pronto ? '#ffffff' : '#e5cbb2', corpo, [x, 0, z]);
    const caixaArte = caixa(grupoAtual, pronto ? impresso : barro, pronto ? '#ffffff' : '#d7baa1', [cx, caixaH / 2, cz], [caixaW, caixaH, prof], .028);
    const attr = caixaArte.geometry.attributes;
    for (let i = 0; i < attr.position.count; i++) {
      const u = attr.position.getX(i) / caixaW + .5;
      attr.uv.setXY(i, u, attr.position.getY(i) / caixaH + .5);
    }
    const tinta = pronto ? esmalte : barro;
    disco(grupoAtual, tinta, pronto ? vermelho : '#c5a88f', [x, h + .018 + tampa / 2, z], bocal * 1.104, tampa, [0, 0, 0], lados);
    disco(grupoAtual, pronto ? aro : barro, pronto ? '#c89869' : '#997e6c', [x, h + .008, z], bocal * 1.061, .041, [0, 0, 0], lados);
    caixa(grupoAtual, tinta, pronto ? cores[1] : '#b39b88', [cx, caixaH + .008, cz], [caixaW - .03, .018, prof - .04]);
    unir(grupoAtual);
  }
  function linhas(pai: T.Group, material: T.LineBasicMaterial) {
    const pontos: number[] = [];
    return {
      traco(...p: XYZ[]) {
        for (let i = 1; i < p.length; i++) pontos.push(...p[i - 1], ...p[i]);
      },
      concluir() {
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(pontos, 3));
        pai.add(new T.LineSegments(geo, material));
      },
    };
  }
  for (const etapa of [forma, esboco]) {
    const malha = etapa === forma;
    const { traco, concluir } = linhas(etapa, malha ? arame : grafite);
    const anel = (r: number, y: number, t: number): XYZ => [x + Math.sin(t) * (r + .007), y, z + Math.cos(t) * (r + .007)];
    const contorno = [...perfil.slice(1, -1), [bocal * 1.104, h + .023], [bocal * 1.104, h + tampa + .01]];
    const n = malha ? 28 : 2;
    for (let j = 0; j < n; j++) {
      const angulo = 2 * Math.PI * j / n + (malha ? 0 : Math.PI / 2 + .297);
      traco(...contorno.map(([r, y]) => anel(r, y, angulo)));
    }
    const aneis = malha ? contorno : [contorno[1], contorno[5], ...contorno.slice(-3)];
    if (malha) for (let i = 1; i <= 9; i++) {
      const y = .19 + (perfil[5][1] - .19) * i / 10;
      aneis.push([perfil[4][0] + (perfil[5][0] - perfil[4][0]) * i / 10, y]);
    }
    for (const [r, y] of aneis) traco(...Array.from({ length: 57 }, (_, i) => anel(r, y, i * Math.PI / 28)));
    const frente = cz + prof / 2 + .008;
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const a = cx + s * caixaW / 2, b = cz + t * prof / 2;
      traco([a, 0, b], [a, caixaH, b], [cx - s * caixaW / 2, caixaH, b], [cx - s * caixaW / 2, caixaH, cz - t * prof / 2]);
      traco([a, 0, b], [cx - s * caixaW / 2, 0, b], [cx - s * caixaW / 2, 0, cz - t * prof / 2]);
    }
    if (malha) {
      for (let i = 1; i < 9; i++) {
        const a = cx + caixaW * (i / 9 - .5);
        traco([a, 0, frente], [a, caixaH, frente]);
      }
      for (let i = 1; i < 16; i++) traco([cx - caixaW / 2, i * caixaH / 16, frente], [cx + caixaW / 2, i * caixaH / 16, frente]);
    } else {
      for (const a of [x - raio, x, x + raio]) traco([a, 0, z], [a, h + tampa + .169, z]);
      for (const y of [.052, perfil[6][1], h, h + tampa]) traco([x - raio - .2, y, z], [x + raio + .2, y, z]);
      for (const s of [-1, 1]) traco([cx + s * caixaW / 2, 0, frente], [cx - s * caixaW / 2, caixaH, frente]);
    }
    concluir();
  }

  const feixe = grupo(raiz);
  const vidro = new T.MeshBasicMaterial({ color: vermelho, side: T.DoubleSide, transparent: true, opacity: .13, depthWrite: false });
  const plano = new T.Mesh(new T.PlaneGeometry(3, caixaH + .25), vidro);
  plano.rotation.y = Math.PI / 2;
  plano.position.y = (caixaH + .25) / 2;
  feixe.add(plano);
  caixa(feixe, m.luz, '#ffe9ce', [0, plano.position.y, 1.5], [.018, caixaH + .25, .018]);
  caixa(feixe, m.luz, vermelho, [0, .016, 0], [.038, .022, 3]);
  m.apoiar(raiz, [cx, .004, cz], caixaW * 1.88, prof * 1.85);
  m.apoiar(raiz, [x, .009, z], raio * 3.6, raio * 3.6);
  return {
    mostrar(valor: number) {
      const a = 4.6 * T.MathUtils.clamp(valor, 0, 1) - 2.3;
      const b = 4.6 * T.MathUtils.clamp(valor - 1, 0, 1) - 2.3;
      limiteA.constant = -a;
      limiteB.constant = a;
      limiteC.constant = -b;
      limiteD.constant = b;
      esboco.visible = valor < 1;
      forma.visible = valor > 0 && valor < 2;
      final.visible = valor > 1;
      feixe.visible = !Number.isInteger(valor);
      feixe.position.x = valor <= 1 ? a : b;
    },
    destruir() {
      liberar(raiz);
      materiais.forEach(mat => mat.dispose());
      vidro.dispose();
      arte.dispose();
    },
  };
}

export async function montar(ctx: Contexto): Promise<Obra> {
  const { m, camera, controles, reduzirMovimento } = ctx;
  const cena = iluminar(vermelho, 4.6);
  const pedra = grupo(cena);
  caixa(pedra, m.pedra, '#dcc1a2', [0, -.23, 0], [4.64, .46, 3.14], .078);
  caixa(pedra, m.pedra, '#b09578', [0, -.495, 0], [4.46, .078, 2.98], .032);
  m.apoiar(pedra, [0, -.54, 0], 6.7, 4.69);
  unir(pedra);
  await intervalo();
  let objeto = construir(ctx, cena), semente = controles.semente;
  let valor = controles.etapa;
  return {
    vistas: [cena],
    enquadrar: a => enquadrar(camera, a, [0, 1.74, 0], [4.66, 4.6, 3.16], [3.46, 1.88, 11.9]),
    atualizar(dt) {
      if (semente !== controles.semente) {
        objeto.destruir();
        objeto = construir(ctx, cena);
        semente = controles.semente;
      }
      const meta = T.MathUtils.clamp(controles.etapa, 0, 2);
      valor = reduzirMovimento ? meta : valor + T.MathUtils.clamp(meta - valor, -dt * 2.7, dt * 2.7);
      objeto.mostrar(valor);
      return valor !== meta;
    },
    destruir: () => objeto.destruir(),
  };
}

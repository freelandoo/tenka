import * as T from 'three';
import { CORES } from '../contrato';
import { enquadrar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { caixa, disco, grupo, liberar, peca, torno, unir, type XYZ } from './modelo';
import { sorteio } from './sorteio';

import { desenho, imprimir } from './frasco';
import { rocha } from './superficies';

const vermelho = CORES.studios.cor;

function construir(ctx: Contexto, cena: T.Scene) {
  const { m, controles, nivel } = ctx;
  const d = desenho(controles.semente);
  const { perfil, h, tampa, bocal, raio, caixaH, caixaW, cores } = d;
  const x = -1.02, z = .42, cx = 1.02, cz = -.55, prof = caixaW * .79;
  const raiz = grupo(cena);
  const arte = imprimir(d, { baixo: 256, medio: 512, alto: 1024 }[nivel], ctx.criarTextura);
  const impresso = new T.MeshPhysicalMaterial({
    vertexColors: true, map: arte, roughness: .6, roughnessMap: m.pedra.roughnessMap,
    bumpMap: m.pedra.map, bumpScale: .006, clearcoat: .25, clearcoatRoughness: .34,
  });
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
    const caixaArte = caixa(grupoAtual, pronto ? impresso : barro, pronto ? '#ffffff' : '#d7baa1', [cx, caixaH / 2, cz], [caixaW, caixaH, prof], .068);
    const attr = caixaArte.geometry.attributes;
    for (let i = 0; i < attr.position.count; i++) {
      const u = attr.position.getX(i) / caixaW + .5;
      if (Math.abs(attr.normal.getX(i)) > .9) attr.color.setXYZ(i, .55, .41, .34);
      attr.uv.setXY(i, u, attr.position.getY(i) / caixaH + .5);
    }
    const tinta = pronto ? esmalte : barro;
    const tampaMesh = disco(grupoAtual, tinta, pronto ? vermelho : '#c5a88f', [x, h + .018 + tampa / 2, z], bocal * 1.104, tampa, [0, 0, 0], lados * 4);
    const p = tampaMesh.geometry.attributes.position;
    for (let j = 0; j < p.count; j++) {
      if (Math.floor(j / 6) % 2 && Math.abs(p.getY(j)) < tampa / 2 - .001)
        p.setXYZ(j, p.getX(j) * .973, p.getY(j), p.getZ(j) * .973);
    }
    tampaMesh.geometry.computeVertexNormals();
    disco(grupoAtual, pronto ? aro : barro, pronto ? '#c89869' : '#997e6c', [x, h + .008, z], bocal * 1.061, .041, [0, 0, 0], lados);
    caixa(grupoAtual, tinta, pronto ? cores[1] : '#b39b88', [cx, caixaH + .008, cz], [caixaW - .126, .018, prof - .126]);
    unir(grupoAtual);
  }
  const r = sorteio(controles.semente + 477);
  function linhas(pai: T.Group, material: T.LineBasicMaterial) {
    const pontos: number[] = [];
    return {
      traco(...p: XYZ[]) {
        for (let i = 1; i < p.length; i++) {
          if (pai !== esboco) { pontos.push(...p[i - 1], ...p[i]); continue; }
          const de = new T.Vector3(...p[i - 1]), ate = new T.Vector3(...p[i]);
          const n = Math.max(1, Math.ceil(de.distanceTo(ate) / .078));
          // Duas passadas assimétricas de lápis; o traço de construção ultrapassa a quina.
          for (let passe = 0; passe < 2; passe++) {
            let anterior = de.clone();
            for (let j = 1; j <= n; j++) {
              const atual = de.clone().lerp(ate, j / n * (passe ? 1.014 : 1));
              const erro = passe ? .021 : .008;
              atual.x += (r() - .5) * erro;
              atual.y += (r() - .5) * erro;
              if (!passe || r() > .23) pontos.push(...anterior.toArray(), ...atual.toArray());
              anterior = atual;
            }
          }
        }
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
      // Hachuras de volume na lateral da caixa, na curva do ombro e sob a tampa.
      for (let j = 0; j < 42; j++) {
        const y = .02 + (.91 * caixaH) * j / 42;
        const lado = cx + caixaW / 2;
        traco([lado, y, frente], [lado, y + .24, frente - prof * (.49 + r() * .48)]);
      }
      for (let j = 0; j < 22; j++) {
        const y = .17 + j * .05;
        traco([x - raio * .94, y, z], [x - raio * (.68 + r() * .17), y + .17, z + .25]);
        const ang = -1.18 + j * .071;
        traco(anel(bocal * 1.105, h + .052, ang), anel(bocal * 1.105, h + tampa * .86, ang + .08));
      }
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
    altura: caixaH,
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
  const cena = iluminar(vermelho, 4.6, 'estudio');
  const pedra = grupo(cena);
  rocha(pedra, m, '#c3a382', [0, -.187, 0], [4.51, .374, 2.99], .064);
  rocha(pedra, m, '#826950', [0, -.405, 0], [4.32, .069, 2.83], .016);
  m.apoiar(pedra, [0, -.448, 0], 6.7, 4.69);
  unir(pedra);
  await intervalo();
  let objeto = construir(ctx, cena), semente = controles.semente;
  let valor = controles.etapa, anterior = valor, destino = valor, inicio = 0;
  return {
    vistas: [cena],
    enquadrar(a) {
      const h = objeto.altura + .19;
      enquadrar(camera, a, [0, 1.51, 0], [4.51, h + .45, 3], [2.92, 1.43, 12.95], [
        [[0, -.22, 0], [4.53, .45, 3.01]],
        [[0, h / 2, 0], [4.31, h, 2.84]],
      ]);
    },
    atualizar(_dt, agora = performance.now()) {
      if (semente !== controles.semente) {
        objeto.destruir();
        objeto = construir(ctx, cena);
        semente = controles.semente;
      }
      const meta = T.MathUtils.clamp(controles.etapa, 0, 2);
      if (meta !== destino) {
        anterior = valor;
        destino = meta;
        inicio = agora;
      }
      const duracao = Math.abs(destino - anterior) > 1 ? 680 : 440;
      const t = T.MathUtils.clamp((agora - inicio) / duracao, 0, 1);
      valor = reduzirMovimento || t === 1 ? meta : T.MathUtils.lerp(anterior, meta, t * t * (3 - 2 * t));
      objeto.mostrar(valor);
      return valor !== meta;
    },
    destruir: () => objeto.destruir(),
  };
}

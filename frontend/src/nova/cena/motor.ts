import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Cena, Controles, Estatisticas, OpcoesCena } from '../contrato';
import { acabamentos, assar, type Materiais } from './acabamento';
import { liberar, type XYZ } from './modelo';

import type { CriarTextura, Medidas, Ponteiro, Superficie } from './protocolo';

interface Destino {
  canvas: Superficie;
  medidas: Medidas;
  criarTextura: CriarTextura;
  sinal: AbortSignal;
  aoQuadro: (dados: Estatisticas) => void;
}
export interface Motor extends Cena {
  redimensionar(medidas: Medidas): void;
  ponteiro(dados: Ponteiro): void;
}

const limites = {
  alto: { dpr: 1.75, textura: 1024, sombra: 2048 },
  medio: { dpr: 1.35, textura: 512, sombra: 1024 },
  baixo: { dpr: 1, textura: 256, sombra: 0 },
};

export interface Contexto extends OpcoesCena {
  m: Materiais;
  criarTextura: CriarTextura;
  camera: T.PerspectiveCamera;
  sinal: AbortSignal;
}
export interface Obra {
  vistas: T.Scene[];
  enquadrar: (aspecto: number) => void;
  atualizar: (dt: number, agora?: number) => boolean;
  ponteiro?: (dados: Ponteiro) => void;
  destruir?: () => void;
}
type Montagem = (ctx: Contexto) => Promise<Obra>;
export const intervalo = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export function iluminar(cor: string, escala: number, clima: 'frio' | 'quente' | 'galpao' | 'estudio' = 'quente') {
  const cena = new T.Scene();
  const frio = clima === 'frio', estudio = clima === 'estudio';
  cena.environmentIntensity = { frio: .105, quente: .175, galpao: .14, estudio: .29 }[clima];
  const sol = new T.DirectionalLight(frio ? '#a2cfff' : '#ffdfbc',
    { frio: 1.02, quente: 1.42, galpao: 1.18, estudio: 2.05 }[clima]);
  sol.position.set(estudio ? -1.45 : -.92, 1.1, .94).multiplyScalar(escala);
  sol.castShadow = true;
  const s = sol.shadow;
  Object.assign(s.camera, { left: -escala, right: escala, top: escala, bottom: -escala, near: .1, far: escala * 4 });
  s.camera.updateProjectionMatrix();
  s.normalBias = .003 * escala;
  s.bias = -.00025;
  s.radius = 2;
  const recorte = new T.DirectionalLight(cor, frio ? .32 : 1.12);
  recorte.position.set(3, 3, -4);
  cena.add(sol, recorte, new T.HemisphereLight(frio ? '#9bbad9' : '#ffefde', '#775444', frio ? .19 : .28));
  return cena;
}

// Ajusta a lente pela projeção dos oito cantos, inclusive durante a troca de câmera.
export function enquadrar(cam: T.PerspectiveCamera, aspecto: number, centro: XYZ, dimensoes: XYZ, olho: XYZ,
  volumes: [XYZ, XYZ][] = [[centro, dimensoes]], seguir?: T.Vector3, peso = 1) {
  const alvo = new T.Vector3(...centro);
  cam.position.set(...olho).add(alvo);
  cam.lookAt(alvo);
  cam.updateMatrixWorld();
  const janela = new T.Box2();
  for (const [pos, [w, h, d]] of volumes) {
    const origem = new T.Vector3(...pos);
    for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) {
      const p = new T.Vector3(x, y, z).add(origem).applyMatrix4(cam.matrixWorldInverse);
      janela.expandByPoint(new T.Vector2(-p.x / p.z, -p.y / p.z));
    }
  }
  const tamanho = janela.getSize(new T.Vector2());
  const meio = janela.getCenter(new T.Vector2());
  const altura = Math.max(tamanho.x / aspecto, tamanho.y) * 1.035;
  if (seguir) {
    const f = seguir.clone().applyMatrix4(cam.matrixWorldInverse);
    const folgaX = (altura * aspecto - tamanho.x) * .46, folgaY = (altura - tamanho.y) * .46;
    meio.x += T.MathUtils.clamp((-f.x / f.z - meio.x) * .42, -folgaX, folgaX) * peso;
    meio.y += T.MathUtils.clamp((-f.y / f.z - meio.y) * .42, -folgaY, folgaY) * peso;
  }
  cam.fov = T.MathUtils.radToDeg(2 * Math.atan(altura / 2));
  cam.setViewOffset(aspecto, 1, meio.x / altura, -meio.y / altura, aspecto, 1);
}

export function aproximar(atual: number, destino: number, dt: number, reduzido: boolean) {
  const v = T.MathUtils.damp(atual, destino, 15, dt);
  return reduzido || Math.abs(v - destino) < .002 ? destino : v;
}

export async function iniciar(destino: Destino, op: OpcoesCena, montar: Montagem): Promise<Motor> {
  const { canvas, criarTextura, medidas } = destino;
  const { nivel, aoEvento } = op;
  const limite = limites[nivel];
  const controles: Controles = { ...op.controles, comando: { ...op.controles.comando } };
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: nivel !== 'baixo' });
  const camera = new T.PerspectiveCamera(35, 1, .05, 120);
  const ouvintes = new AbortController();
  const sinal = ouvintes.signal;
  destino.sinal.addEventListener('abort', () => ouvintes.abort(), { signal: sinal });
  let obra: Obra | undefined, m: Materiais | undefined;
  let grao: T.WebGLRenderTarget | undefined, ambiente: T.WebGLRenderTarget | undefined;
  let madeira: T.WebGLRenderTarget | undefined, rocha: T.WebGLRenderTarget | undefined;
  let sombraAoParar = false;
  let pedido = 0, ultimo = 0, quadros = 0, amostras = 0, tempo = 0;
  let dpr = 0, densidade = 0, encerrada = false;
  let pausa = false, perdido = false;
  const sujas = new Set<T.Scene>();

  function destruir() {
    if (encerrada) return;
    encerrada = true;
    ouvintes.abort();
    cancelAnimationFrame(pedido);
    obra?.destruir?.();
    obra?.vistas.forEach(liberar);
    m?.destruir();
    grao?.dispose();
    madeira?.dispose();
    rocha?.dispose();
    ambiente?.dispose();
    renderer.dispose();
    if (!perdido) renderer.forceContextLoss();
  }
  function falhar() {
    if (sinal.aborted) return;
    destruir();
    aoEvento({ tipo: 'perdida' });
  }
  canvas.addEventListener('webglcontextlost', (evento: Event) => {
    evento.preventDefault();
    perdido = true;
    falhar();
  }, { signal: sinal });

  function solicitar() {
    if (!pedido && !pausa && !sinal.aborted) pedido = requestAnimationFrame(quadro);
  }
  function visibilidade() {
    cancelAnimationFrame(pedido);
    pedido = ultimo = amostras = tempo = 0;
    solicitar();
  }
  function estatisticas(): Estatisticas {
    const { render, memory } = renderer.info;
    return { quadros, dpr, chamadas: render.calls, triangulos: render.triangles, geometrias: memory.geometries, texturas: memory.textures };
  }
  function quadro(agora: number) {
    pedido = 0;
    if (!obra || sinal.aborted || pausa) return;
    try {
      if (ultimo && agora - ultimo < 120) {
        amostras++;
        tempo += agora - ultimo;
        if (amostras >= 12) {
          if (tempo / amostras > 24 && dpr > .75) dpr = Math.max(.75, dpr - .2);
          amostras = tempo = 0;
        }
      }
      const dt = ultimo && agora - ultimo < 120 ? T.MathUtils.clamp((agora - ultimo) / 1000, 0, .05) : 1 / 60;
      // O buffer só muda imediatamente antes de desenhar com a nova projeção.
      const { largura, altura } = medidas;
      const mudouDpr = densidade !== medidas.dpr;
      if (mudouDpr) {
        densidade = medidas.dpr;
        dpr = Math.min(densidade, limite.dpr);
      }
      if (mudouDpr || canvas.width !== Math.floor(largura * dpr) || canvas.height !== Math.floor(altura * dpr) || !quadros) {
        renderer.setDrawingBufferSize(largura, altura, dpr);
      }
      const continua = obra.atualizar(dt, agora);
      if (sinal.aborted) return;
      if (sombraAoParar && !continua) {
        obra.vistas.forEach(v => sujas.add(v));
        sombraAoParar = false;
      }
      obra.enquadrar(largura / altura);
      const duplo = obra.vistas.length === 2;
      const corte = Math.round(T.MathUtils.clamp(controles.divisor, 0, 1) * canvas.width);
      renderer.info.reset();
      renderer.setScissorTest(duplo);
      obra.vistas.forEach((vista, i) => {
        if (duplo) {
          const x = i ? corte : 0, w = i ? canvas.width - corte : corte;
          if (!w) return;
          renderer.setScissor(x / dpr, 0, w / dpr, canvas.height / dpr);
        }
        renderer.shadowMap.needsUpdate = !!limite.sombra && sujas.delete(vista);
        renderer.render(vista, camera);
      });
      renderer.setScissorTest(false);
      quadros++;
      if (quadros > 1) destino.aoQuadro(estatisticas());
      ultimo = agora;
      if (continua) solicitar();
    } catch (erro) {
      if (!quadros) throw erro;
      console.error(erro);
      falhar();
    }
  }

  try {
    renderer.info.autoReset = false;
    // Conferir erro de shader obriga a esperar a GPU e trava a página na primeira abertura.
    renderer.debug.checkShaderErrors = false;
    renderer.localClippingEnabled = op.divisao === 'studios';
    renderer.shadowMap.enabled = !!limite.sombra;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    await intervalo();
    sinal.throwIfAborted();
    grao = assar(renderer, limite.textura);
    rocha = assar(renderer, limite.textura, 'rocha');
    if (op.divisao === 'tech' || op.divisao === 'group') madeira = assar(renderer, limite.textura, 'madeira');
    await intervalo();
    sinal.throwIfAborted();
    const sala = new RoomEnvironment(), pmrem = new T.PMREMGenerator(renderer);
    try {
      ambiente = pmrem.fromScene(sala, .04, .1, 100, { size: nivel === 'alto' ? 128 : 64 });
    } finally { sala.dispose(); pmrem.dispose(); }
    await intervalo();
    sinal.throwIfAborted();
    m = acabamentos(grao.texture, madeira?.texture, rocha.texture);
    obra = await montar({ ...op, controles, m, criarTextura, camera, sinal });
    sinal.throwIfAborted();
    for (const vista of obra.vistas) {
      vista.environment = ambiente.texture;
      vista.traverse(obj => {
        if (obj instanceof T.DirectionalLight) obj.shadow.mapSize.setScalar(limite.sombra);
      });
      sujas.add(vista);
      await renderer.compileAsync(vista, camera);
      sinal.throwIfAborted();
    }
    quadro(performance.now());
    sinal.throwIfAborted();
    return {
      redimensionar(novas) {
        Object.assign(medidas, novas);
        solicitar();
      },
      ponteiro(dados) { obra?.ponteiro?.(dados); },
      definir(parcial) {
        if (sinal.aborted) return;
        const antes = controles.comando;
        const mudou = Object.entries(parcial).some(([k, v]) => k === 'comando'
          ? antes.x !== parcial.comando?.x || antes.y !== parcial.comando?.y : controles[k as keyof Controles] !== v);
        if (!mudou) return;
        const refazer = (op.divisao === 'tech' && parcial.ramo !== undefined && parcial.ramo !== controles.ramo)
          || ((op.divisao === 'games' || op.divisao === 'studios') && parcial.semente !== undefined && parcial.semente !== controles.semente);
        if (refazer) obra!.vistas.forEach(v => sujas.add(v));
        if (op.divisao === 'group' || op.divisao === 'studios') sombraAoParar = true;
        Object.assign(controles, parcial);
        if (parcial.comando) controles.comando = { ...parcial.comando };
        solicitar();
      },
      pausar(pausada) {
        if (pausa === pausada) return;
        pausa = pausada;
        visibilidade();
      },
      estatisticas,
      destruir,
    };
  } catch (erro) { destruir(); throw erro; }
}

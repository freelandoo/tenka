import * as T from 'three';
import { aproximar, iluminar, intervalo, type Contexto, type Obra } from './motor';
import { grupo, liberar } from './modelo';
import { sorteio } from './sorteio';

interface Oficina extends Contexto {
  raiz: T.Group;
  r: () => number;
  guardar: <R extends T.Material | T.Texture>(recurso: R) => R;
}
interface Pose {
  azimute: number;
  elevacao: number;
  centro: number;
  recorte: string;
}

// Mede a silhueta projetada, sem as margens transparentes da sombra.
// Uma caixa envolvente superestima muito o volume das peças giradas e explodidas.
function ajustar(camera: T.PerspectiveCamera, raiz: T.Group, aspecto: number, contato: T.Material) {
  raiz.updateWorldMatrix(true, true);
  const matriz = new T.Matrix4(), instancia = new T.Matrix4(), ponto = new T.Vector3();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  raiz.traverseVisible(o => {
    if (!(o instanceof T.Mesh || o instanceof T.Line) || o.material === contato) return;
    const p = o.geometry.attributes.position;
    const n = o instanceof T.InstancedMesh ? o.count : 1;
    for (let i = 0; i < n; i++) {
      matriz.multiplyMatrices(camera.matrixWorldInverse, o.matrixWorld);
      if (o instanceof T.InstancedMesh) {
        o.getMatrixAt(i, instancia);
        matriz.multiply(instancia);
      }
      for (let j = 0; j < p.count; j++) {
        ponto.fromBufferAttribute(p, j).applyMatrix4(matriz);
        const x = -ponto.x / ponto.z, y = -ponto.y / ponto.z;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  });
  const altura = Math.max((y1 - y0) / .8, (x1 - x0) / (.92 * aspecto));
  camera.fov = T.MathUtils.radToDeg(2 * Math.atan(altura / 2));
  camera.setViewOffset(aspecto, 1, (x0 + x1) / (2 * altura), -(y0 + y1) / (2 * altura), aspecto, 1);
}

export function vitrine(pose: Pose, construir: (oficina: Oficina) => (acao: number) => void) {
  return async (ctx: Contexto): Promise<Obra> => {
    const { controles, camera, reduzirMovimento, m } = ctx;
    const cena = iluminar(pose.recorte, 6, 'estudio');
    cena.environmentIntensity = .52;
    const borda = new T.DirectionalLight('#dbebff', 2.15);
    borda.position.set(-3, 2, -3);
    cena.add(borda);
    camera.position.set(0, pose.centro + 11 * Math.sin(pose.elevacao), 11 * Math.cos(pose.elevacao));
    camera.lookAt(0, pose.centro, 0);
    camera.updateMatrixWorld();
    await intervalo();
    ctx.sinal.throwIfAborted();

    function criar(semente: number) {
      const raiz = grupo(cena);
      const recursos = new Set<T.Material | T.Texture>();
      function guardar<R extends T.Material | T.Texture>(recurso: R) {
        recursos.add(recurso);
        return recurso;
      }
      function destruir() {
        liberar(raiz);
        recursos.forEach(recurso => recurso.dispose());
      }
      try {
        const posar = construir({ ...ctx, raiz, r: sorteio(semente), guardar });
        return { raiz, posar, destruir, semente };
      } catch (erro) { destruir(); throw erro; }
    }
    let modelo = criar(controles.semente);
    let acao = controles.acao, giro = controles.giro;
    return {
      vistas: [cena],
      enquadrar: aspecto => ajustar(camera, modelo.raiz, aspecto, m.contato),
      atualizar(dt) {
        if (modelo.semente !== controles.semente) {
          const anterior = modelo;
          modelo = criar(controles.semente);
          anterior.destruir();
        }
        const destino = T.MathUtils.clamp(controles.acao, 0, 1);
        const volta = T.MathUtils.clamp(controles.giro, -.5, .5);
        acao = aproximar(acao, destino, dt, reduzirMovimento);
        giro = aproximar(giro, volta, dt, reduzirMovimento);
        modelo.raiz.rotation.y = pose.azimute + giro * Math.PI * 2;
        modelo.posar(acao);
        return acao !== destino || giro !== volta;
      },
      destruir: () => modelo.destruir(),
    };
  };
}

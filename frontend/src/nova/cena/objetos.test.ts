import * as T from 'three';
import { expect, it } from 'vitest';
import { CONTROLES_INICIAIS, type Objeto } from '../contrato';
import { acabamentos } from './acabamento';
import * as catraca from './objetos/catraca';
import * as maquete from './objetos/maquete';
import * as oculos from './objetos/oculos';
import * as fliperama from './objetos/fliperama';
import * as simbolo from './objetos/simbolo';

const modelos = { catraca, maquete, oculos, fliperama, simbolo };

async function medir(divisao: Objeto, semente: number) {
  const camera = new T.PerspectiveCamera();
  const controles = { ...CONTROLES_INICIAIS, semente };
  const m = acabamentos(new T.Texture());
  const desenho: number[][] = [];
  const obra = await modelos[divisao].montar({
    divisao, camera, controles, m, nivel: 'alto', reduzirMovimento: true,
    sinal: new AbortController().signal, aoEvento: () => {},
    criarTextura: lado => ({
      width: lado, height: lado,
      getContext: () => ({ scale() {}, fillRect: (...args: number[]) => desenho.push(args) }),
    } as unknown as OffscreenCanvas),
  });
  const formas: number[][] = [];
  let chamadas = 0, triangulos = 0;
  for (const acao of [0, .5, 1]) {
    controles.acao = acao;
    controles.giro = acao === .5 ? .32 : 0;
    expect(obra.atualizar(1 / 60)).toBe(false);
    for (const aspecto of [1, 4 / 3, 1.6]) {
      obra.enquadrar(aspecto);
      let passes = 0, tris = 0, limite = 0, alto = -Infinity, baixo = Infinity;
      obra.vistas[0].traverseVisible(o => {
        if (!(o instanceof T.Mesh)) return;
        const p = o.geometry.attributes.position;
        const vezes = o.castShadow ? 2 : 1;
        passes += vezes * (Array.isArray(o.material) ? o.geometry.groups.length : 1);
        tris += vezes * (o.geometry.index?.count ?? p.count) / 3 * (o instanceof T.InstancedMesh ? o.count : 1);
        if (o.material === m.contato) return;
        const v = new T.Vector3(), matriz = new T.Matrix4();
        let soma = 0;
        for (let i = 0; i < (o instanceof T.InstancedMesh ? o.count : 1); i++) {
          if (o instanceof T.InstancedMesh) o.getMatrixAt(i, matriz);
          for (let j = 0; j < p.count; j++) {
            v.fromBufferAttribute(p, j).applyMatrix4(matriz).applyMatrix4(o.matrixWorld).project(camera);
            limite = Math.max(limite, Math.abs(v.x), Math.abs(v.y));
            alto = Math.max(alto, v.y);
            baixo = Math.min(baixo, v.y);
            soma += v.x + 3 * v.y + 7 * v.z;
          }
        }
        formas.push([p.count, soma]);
      });
      expect(limite).toBeLessThan(1);
      expect(limite).toBeGreaterThan(.74);
      const inicial = divisao === 'catraca' || divisao === 'oculos' ? 0 : 1;
      if (aspecto === 4 / 3 && acao === inicial) {
        console.log(divisao, semente, passes, tris, 'altura', (alto - baixo) / 2);
        expect((alto - baixo) / 2).toBeGreaterThan(.71);
      }
      chamadas = Math.max(chamadas, passes);
      triangulos = Math.max(triangulos, tris);
    }
  }
  obra.destruir?.();
  expect(obra.vistas[0].children.some(o => o instanceof T.Group)).toBe(false);
  m.destruir();
  expect(chamadas).toBeLessThanOrEqual(60);
  expect(triangulos).toBeLessThanOrEqual(90000);
  return { formas, desenho, chamadas, triangulos };
}

it.each(Object.keys(modelos) as Objeto[])('%s monta, cabe no quadro, respeita o orçamento e repete a semente', async nome => {
  const inicial = await medir(nome, 7);
  expect(await medir(nome, 7)).toEqual(inicial);
  if (nome === 'maquete') expect((await medir(nome, 8)).formas).not.toEqual(inicial.formas);
  if (nome === 'fliperama') expect((await medir(nome, 8)).desenho).not.toEqual(inicial.desenho);
});

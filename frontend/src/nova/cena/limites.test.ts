import { it, expect, vi } from 'vitest';
import * as T from 'three';
import { CONTROLES_INICIAIS } from '../contrato';
import { acabamentos } from './acabamento';
import type { Contexto } from './motor';
import * as group from './group';
import * as tech from './tech';
import * as studios from './studios';
import * as games from './games';

it('confere geometria, limites e repouso', async () => {
  const fake = new Proxy({}, { get: () => () => { } });
  const mock = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as CanvasRenderingContext2D);
  for (const divisao of ['group', 'tech', 'studios', 'games'] as const) {
    for (const nivel of ['baixo', 'medio', 'alto'] as const) {
      const ctl = new AbortController();
      const ctx: Contexto = { m: acabamentos(new T.Texture()), canvas: document.createElement('canvas'), sinal: ctl.signal, camera: new T.PerspectiveCamera(), controles: { ...CONTROLES_INICIAIS }, nivel, divisao, aoEvento: () => { }, reduzirMovimento: true };
      const obra = await ({ group, tech, studios, games }[divisao]).montar(ctx);
      let chamadas = 0, triangulos = 0, maxX = 0, maxY = 0;
      for (let i = 0; i < 3; i++) {
        ctx.controles.foco = (['tech', 'studios', 'games'] as const)[i];
        ctx.controles.ramo = (['clinica', 'loja', 'oficina'] as const)[i];
        ctx.controles.etapa = [0, 1.45, 2][i];
        ctx.controles.jogando = !!i;
        ctx.controles.semente = [7, 17, 72][i];
        expect(obra.atualizar(1 / 60)).toBe(false);
        for (const a of [390 / 360, 1100 / 800, 3.5]) {
          obra.enquadrar(a);
          let calls = 0, tris = 0;
          for (const cena of obra.vistas) {
            cena.updateMatrixWorld();
            cena.traverseVisible(o => {
              if (!(o instanceof T.Mesh || o instanceof T.Line)) return;
              const passes = nivel !== 'baixo' && o.castShadow ? 2 : 1;
              calls += passes;
              const n = o instanceof T.InstancedMesh ? o.count : 1;
              const geo = o.geometry;
              if (o instanceof T.Mesh) tris += passes * n * (geo.index?.count ?? geo.attributes.position.count) / 3;
              if (o.material === ctx.m.contato) return;
              const pt = new T.Vector3(), mat = new T.Matrix4();
              for (let k = 0; k < n; k++) {
                if (o instanceof T.InstancedMesh) o.getMatrixAt(k, mat);
                for (let j = 0; j < geo.attributes.position.count; j++) {
                  pt.fromBufferAttribute(geo.attributes.position, j).applyMatrix4(mat).applyMatrix4(o.matrixWorld).project(ctx.camera);
                  maxX = Math.max(maxX, Math.abs(pt.x)); maxY = Math.max(maxY, Math.abs(pt.y));
                }
              }
            });
          }
          chamadas = Math.max(calls, chamadas);
          triangulos = Math.max(triangulos, tris);
        }
      }
      console.log(divisao, nivel, chamadas, triangulos, maxX.toFixed(3), maxY.toFixed(3));
      expect.soft(chamadas).toBeLessThanOrEqual({ baixo: 60, medio: 90, alto: 120 }[nivel]);
      expect.soft(triangulos).toBeLessThanOrEqual({ baixo: 50000, medio: 110000, alto: 180000 }[nivel]);
      expect.soft(Math.max(maxX, maxY)).toBeLessThanOrEqual(1);
      ctl.abort(); obra.destruir?.(); ctx.m.destruir();
    }
  }
  mock.mockRestore();
}, 60000);

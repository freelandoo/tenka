import { expect, it } from 'vitest';
import { galpao, livre, partida } from './galpao';

it('reproduz a planta e varia com a semente', () => {
  expect(galpao(7)).toEqual(galpao(7));
  expect(galpao(7)).not.toEqual(galpao(8));
});

it('percorre os corredores com a colisão do jogo e entrega todas as caixas', () => {
  for (let s = 0; s < 256; s++) {
    const p = galpao(s), jogo = partida(p);
    const ir = (x: number, z: number) => {
      for (let i = 0; i < 120; i++) {
        const dx = x - jogo.pos.x, dz = z - jogo.pos.z;
        if (Math.hypot(dx, dz) < .04 || jogo.entregas.size === 3) return;
        const escala = Math.max(.06, Math.abs(dx), Math.abs(dz));
        if (!jogo.mover(dx / escala, -dz / escala, 1 / 60)) break;
      }
      throw new Error('Caminho bloqueado na semente ' + s + ' até ' + x + ',' + z);
    };
    for (const { x, z } of p.caixas) {
      ir(x, 0);
      ir(x, z);
      ir(x, -z);
      ir(x, 0);
    }
    expect(jogo.entregas.size).toBe(3);
    expect(p.obstaculos.every(o => !livre(p, o.x, o.z))).toBe(true);
  }
});

import { sorteio } from './sorteio';

export interface Ponto { x: number; z: number }
export interface Obstaculo extends Ponto { w: number; d: number; estante: boolean }
export const inicio = { x: 0, z: 0 };
export const meiaLargura = 5, meioFundo = 3.6;
const folga = .86; // inclui a carga projetada à frente do garfo

export function galpao(semente: number) {
  const r = sorteio(semente);
  const obstaculos: Obstaculo[] = [];
  for (const sinal of [-1, 1]) {
    for (const lado of [-1, 1]) {
      obstaculos.push({ x: sinal * 4.47, z: lado * 1.65, w: .84, d: 2.9, estante: true });
      // Reservados os eixos x = -3, 0, 3 e a travessia z = 0, com folga para girar.
      if (r() > .18) obstaculos.push({
        x: sinal * 1.5, z: lado * (1.48 + r() * .8), w: .82 + r() * .24, d: .86 + r() * .28, estante: false,
      });
    }
  }
  const caixas: Ponto[] = [], zonas: Ponto[] = [];
  for (const x of [-3, 0, 3]) {
    const lado = r() < .5 ? 1 : -1;
    caixas.push({ x, z: lado * 2.5 });
    zonas.push({ x, z: -lado * 2.5 });
  }
  return { obstaculos, caixas, zonas };
}
export type Planta = ReturnType<typeof galpao>;

export function livre({ obstaculos }: Planta, x: number, z: number) {
  return Math.abs(x) <= meiaLargura - folga && Math.abs(z) <= meioFundo - folga &&
    obstaculos.every(o => Math.abs(x - o.x) >= o.w / 2 + folga || Math.abs(z - o.z) >= o.d / 2 + folga);
}

export function partida(planta: Planta) {
  const pos = { ...inicio };
  const retiradas = new Set<number>(), entregas = new Set<number>();
  let carga = -1, angulo = Math.PI;
  function proximo(p: Ponto) { return Math.hypot(pos.x - p.x, pos.z - p.z) < .67; }
  function mover(x: number, y: number, dt: number) {
    const norma = Math.hypot(x, y);
    if (!norma || entregas.size === 3) return false;
    const passo = dt * 3.6 / Math.max(1, norma);
    const anterior = { ...pos }, rotacao = angulo;
    angulo = Math.atan2(x, -y);
    if (livre(planta, pos.x + x * passo, pos.z)) pos.x += x * passo;
    if (livre(planta, pos.x, pos.z - y * passo)) pos.z -= y * passo;
    if (carga < 0) {
      carga = planta.caixas.findIndex((p, i) => !retiradas.has(i) && proximo(p));
      if (carga >= 0) retiradas.add(carga);
    } else {
      const zona = planta.zonas.findIndex((p, i) => !entregas.has(i) && proximo(p));
      if (zona >= 0) {
        entregas.add(zona);
        carga = -1;
      }
    }
    return anterior.x !== pos.x || anterior.z !== pos.z || rotacao !== angulo;
  }
  return { pos, mover, retiradas, entregas, get carga() { return carga; }, get angulo() { return angulo; } };
}

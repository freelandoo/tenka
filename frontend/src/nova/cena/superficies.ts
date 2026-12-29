import * as T from 'three';
import { peca, type XYZ } from './modelo';
import type { Materiais } from './acabamento';

// O mesmo deslocamento nas arestas compartilhadas mantém os seis lados fechados.
export function rocha(g: T.Group, m: Materiais, cor: string, pos: XYZ, tamanho: XYZ, raio: number) {
  const [w, h, d] = tamanho;
  const cortes = (v: number) => Math.min(24, Math.max(3, Math.ceil(v * 4)));
  const geo = new T.BoxGeometry(w, h, d, cortes(w), cortes(h), cortes(d));
  const { position: p, normal: n, uv } = geo.attributes;
  const meio = new T.Vector3(w / 2, h / 2, d / 2);
  const interno = meio.clone().addScalar(-raio);
  const minimo = interno.clone().negate(), tinta = new T.Color(cor);
  const v = new T.Vector3(), centro = new T.Vector3(), normal = new T.Vector3();
  const mesh = peca(g, m.rocha, cor, geo, pos);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const s = Math.sin(v.x * 136.2 + v.y * 51.63 + v.z * 69.14 + pos[0] * 3.5);
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    uv.setXY(i, (nx ? v.z : v.x) * .39 + pos[0], (ny ? v.z : v.y) * .39 + pos[1]);
    // Aproxima a primeira fileira de cada borda para chanfrar sem subdividir todo o miolo.
    for (const eixo of ['x', 'y', 'z'] as const) {
      const passo = 2 * meio[eixo] / cortes(2 * meio[eixo]);
      if (Math.abs(meio[eixo] - Math.abs(v[eixo]) - passo) < .0001)
        v[eixo] = Math.sign(v[eixo]) * interno[eixo];
    }
    centro.copy(v).clamp(minimo, interno);
    normal.subVectors(v, centro).normalize();
    const quina = Math.abs(normal.x) + Math.abs(normal.y) + Math.abs(normal.z) > 1.01;
    v.copy(centro).addScaledVector(normal, raio * (1 + s * (quina ? .21 : .039)));
    p.setXYZ(i, v.x, v.y, v.z);
    n.setXYZ(i, normal.x, normal.y, normal.z);
    const tom = tinta.clone().multiplyScalar((quina ? 1.23 : 1) + s * .085);
    geo.attributes.color.setXYZ(i, tom.r, tom.g, tom.b);
  }
  return mesh;
}

// Luz difusa e oclusão gravadas na malha uma vez, sem transparências sobrepostas.
export function superficie(g: T.Group, mat: T.Material, pos: XYZ, w: number, h: number, horizontal: boolean,
  nx: number, ny: number, pintar: (x: number, y: number) => T.Color) {
  const geo = new T.PlaneGeometry(w, h, nx, ny);
  const { position: p } = geo.attributes;
  peca(g, mat, '#ffffff', geo, pos, horizontal ? [-Math.PI / 2, 0, 0] : [0, 0, 0]);
  for (let i = 0; i < p.count; i++) {
    const cor = pintar(pos[0] + p.getX(i), horizontal ? pos[2] - p.getY(i) : pos[1] + p.getY(i));
    geo.attributes.color.setXYZ(i, cor.r, cor.g, cor.b);
  }
  return geo;
}

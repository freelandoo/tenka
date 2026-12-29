import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type XYZ = [number, number, number];
export const giro = Math.PI / 2;
export const ferro = '#302d2c', cobre = '#b67945', marfim = '#fff1d6';
export const zero: XYZ = [0, 0, 0];

export function grupo(pai: T.Object3D, pos: XYZ = zero, rot: XYZ = zero) {
  const g = new T.Group();
  g.position.set(...pos);
  g.rotation.set(...rot);
  pai.add(g);
  return g;
}

// 6 faces, 12 chanfros e 8 cantos. Normais das faces interpoladas no bisel.
function bloco([w, h, d]: XYZ, raio: number) {
  const r = Math.min(raio, Math.min(w, h, d) * .48);
  const meio = [w / 2, h / 2, d / 2];
  const p: number[] = [], n: number[] = [], uv: number[] = [], indices: number[] = [];
  const v = (c: number, a: number) => 3 * c + a;
  const sinal = (c: number, a: number) => c & (1 << a) ? 1 : -1;
  for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) {
    for (let i = 0; i < 3; i++) {
      p.push(sinal(c, i) * (meio[i] - (i === a ? 0 : r)));
      n.push(i === a ? sinal(c, i) : 0);
    }
    uv.push(...[1, 2].map(j => (sinal(c, (a + j) % 3) + 1) * .5));
  }
  function face(i: number, j: number, k: number, l?: number) {
    const a = new T.Vector3().fromArray(p, i * 3);
    const normal = new T.Vector3().fromArray(p, j * 3).sub(a)
      .cross(new T.Vector3().fromArray(p, k * 3).sub(a));
    const f = l === undefined ? [i, j, k] : [i, j, k, i, k, l];
    indices.push(...(normal.dot(a) > 0 ? f : f.reverse()));
  }
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, e = (a + 2) % 3;
    for (const c of [0, 1 << a])
      face(v(c, a), v(c | 1 << b, a), v(7 ^ (1 << a) ^ c, a), v(c | 1 << e, a));
    for (let c = 0; c < 8; c++) if (!(c & 1 << a))
      face(v(c, b), v(c, e), v(c | 1 << a, e), v(c | 1 << a, b));
  }
  for (let c = 0; c < 8; c++) face(v(c, 0), v(c, 1), v(c, 2));
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(n, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return geo;
}

export function peca(pai: T.Object3D, mat: T.Material, cor: string, geo: T.BufferGeometry, pos: XYZ, rot: XYZ = zero) {
  const m = new T.Mesh(geo, mat);
  const c = new T.Color(cor);
  const cores = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < cores.length; i += 3) c.toArray(cores, i);
  geo.setAttribute('color', new T.BufferAttribute(cores, 3));
  m.position.set(...pos);
  m.rotation.set(...rot);
  pai.add(m);
  return m;
}

export function caixa(pai: T.Object3D, mat: T.Material, cor: string, pos: XYZ, tamanho: XYZ, raio = .025, rot: XYZ = zero) {
  return peca(pai, mat, cor, bloco(tamanho, raio), pos, rot);
}

export function torno(perfil: number[][], lados = 20, inicio = 0, arco = Math.PI * 2) {
  return new T.LatheGeometry(perfil.map(([x, y]) => new T.Vector2(x, y)), lados, inicio, arco);
}

export function disco(pai: T.Object3D, mat: T.Material, cor: string, pos: XYZ, raio: number, h: number, rot: XYZ = zero, lados = 12) {
  const b = Math.min(h * .23, raio * .14, .028), t = h / 2;
  return peca(pai, mat, cor, torno([[0, -t], [raio - b, -t], [raio, b - t], [raio, t - b], [raio - b, t], [0, t]], lados), pos, rot);
}

export function fio(pai: T.Object3D, mat: T.Material, cor: string, pontos: XYZ[], raio: number, passos = 16) {
  const curva = new T.CatmullRomCurve3(pontos.map(p => new T.Vector3(...p)));
  return peca(pai, mat, cor, new T.TubeGeometry(curva, passos, raio, 6), zero);
}

export function serie(pai: T.Object3D, mat: T.Material, cor: string, tamanho: XYZ, posicoes: XYZ[], raio = .012) {
  const geo = bloco(tamanho, raio);
  geo.setAttribute('color', new T.BufferAttribute(new Float32Array(72).fill(1), 3));
  const m = new T.InstancedMesh(geo, mat, posicoes.length);
  posicoes.forEach((pos, i) => {
    m.setMatrixAt(i, new T.Matrix4().makeTranslation(...pos));
    m.setColorAt(i, new T.Color(cor));
  });
  m.castShadow = m.receiveShadow = mat instanceof T.MeshStandardMaterial;
  pai.add(m);
  return m;
}

// Congela somente o subgrupo rígido. Malhas instanciadas e luzes continuam independentes.
export function unir(raiz: T.Group) {
  raiz.updateWorldMatrix(true, true);
  const inv = raiz.matrixWorld.clone().invert();
  const lotes = new Map<T.Material, T.BufferGeometry[]>();
  const originais: T.Mesh[] = [];
  raiz.traverse(obj => {
    if (!(obj instanceof T.Mesh) || obj instanceof T.InstancedMesh) return;
    const geo = obj.geometry as T.BufferGeometry;
    geo.applyMatrix4(new T.Matrix4().multiplyMatrices(inv, obj.matrixWorld));
    if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
    if (!lotes.has(obj.material)) lotes.set(obj.material, []);
    lotes.get(obj.material)!.push(geo);
    originais.push(obj);
  });
  for (const m of originais) m.removeFromParent();
  for (const [mat, geos] of lotes) {
    const mesh = new T.Mesh(mergeGeometries(geos), mat);
    mesh.receiveShadow = mesh.castShadow = mat instanceof T.MeshStandardMaterial;
    raiz.add(mesh);
    for (const geo of geos) geo.dispose();
  }
}

export function liberar(raiz: T.Object3D) {
  raiz.traverse(obj => {
    if (obj instanceof T.Mesh || obj instanceof T.Line) obj.geometry.dispose();
    if (obj instanceof T.InstancedMesh) obj.dispose();
    if (obj instanceof T.DirectionalLight) obj.shadow.dispose();
  });
  raiz.removeFromParent();
}

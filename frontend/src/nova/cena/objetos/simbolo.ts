import * as T from 'three';
import { grupo, type XYZ } from '../modelo';
import { vitrine } from '../vitrine';

type Ponto = [number, number];

// Traçado original da marca (`TRIANGULOS` em Logo.tsx, viewBox 157,22 × 148,01):
// dois triângulos vazados que se cruzam. O segundo fica um pouco à frente, para
// as faces não coincidirem e o cruzamento aparecer.
const partes: { borda: Ponto[]; furo: Ponto[]; deslocamento: XYZ; frente: number }[] = [
  {
    borda: [[0, 0], [157.22, 0], [144.88, 20.95], [90.57, 113.05], [78.37, 133.74], [66.71, 113.82], [12.27, 20.95]],
    furo: [[78.89, 93.13], [36.58, 20.95], [121.45, 20.95]], deslocamento: [0, .62, -.3], frente: 0,
  },
  {
    borda: [[157.22, 148.01], [0, 148.01], [12.35, 127.06], [66.65, 34.96], [78.85, 14.27], [90.51, 34.19], [144.95, 127.06]],
    furo: [[78.33, 54.87], [120.64, 127.06], [35.77, 127.06]], deslocamento: [0, -.62, .3], frente: .1,
  },
];

function pontos(caminho: Ponto[]) {
  return caminho.map(([x, y]) => new T.Vector2((x - 78.61) / 44, (74 - y) / 44));
}

export const montar = vitrine({ azimute: -.34, elevacao: .146, centro: 2.49, recorte: '#f6cd93' },
  ({ raiz, r, m }) => {
    const espessura = .295 + .239 * r();
    const metal = new T.Color(r() > .5 ? '#d7ad79' : '#c6cace');
    const pedra = new T.Color(r() > .5 ? '#484444' : '#37383d');
    const pecas = partes.map(({ borda, furo }) => {
      const forma = new T.Shape(pontos(borda));
      const vertices = pontos(furo);
      forma.holes = [new T.Path(T.ShapeUtils.isClockWise(vertices) ? vertices.reverse() : vertices)];
      // O bisel avança para dentro. O perímetro externo continua nas coordenadas da marca.
      const geo = new T.ExtrudeGeometry(forma, {
        depth: espessura, bevelThickness: .025, bevelSize: .018, bevelOffset: -.018, bevelSegments: 3,
      });
      const { position, uv } = geo.attributes;
      const cores = new Float32Array(position.count * 3);
      for (const faixa of geo.groups) {
        const cor = faixa.materialIndex === 0 ? pedra : metal;
        for (let i = faixa.start; i < faixa.start + faixa.count; i++) {
          cor.toArray(cores, i * 3);
          uv.setXY(i, uv.getX(i) * .41, uv.getY(i) * .41);
        }
      }
      geo.setAttribute('color', new T.BufferAttribute(cores, 3));
      const mesh = new T.Mesh(geo, [m.rocha, m.metal]);
      mesh.castShadow = mesh.receiveShadow = true;
      raiz.add(mesh);
      return mesh;
    });
    const sombra = grupo(raiz);
    m.apoiar(sombra, [0, 0, 0], 5.68, 1.84);
    return acao => {
      pecas.forEach((peca, i) => {
        const tempo = 1 - T.MathUtils.smoothstep(acao, (1 - i) * .12, 1 - i * .12);
        const [x, y, z] = partes[i].deslocamento;
        peca.position.set(x * tempo, 2.504 + y * tempo, z * tempo - espessura / 2 + partes[i].frente);
      });
      sombra.position.y = pecas[1].position.y - 1.689;
    };
  });

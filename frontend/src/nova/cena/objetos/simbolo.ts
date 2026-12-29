import * as T from 'three';
import { grupo, type XYZ } from '../modelo';
import { vitrine } from '../vitrine';

type Ponto = [number, number];

// Coordenadas do viewBox 100 × 100 de TenkaSymbol.tsx. Cortes horizontais
// em y=17, 50 e 88 interpolam as próprias retas do SVG, sem alterar o contorno.
const t = 12 * (50 - 38) / 19;
const b = 7 + (92 - 88) * 28 / 42;
const partes: { borda: Ponto[]; furos: Ponto[][]; deslocamento: XYZ }[] = [
  {
    borda: [[7, 8], [93, 8], [87, 17], [13, 17]],
    furos: [], deslocamento: [0, .87, -.27],
  },
  {
    borda: [[13, 17], [87, 17], [65, 50], [50 + t, 50], [50, 38], [50 - t, 50], [35, 50]],
    furos: [[[28, 23], [46, 23], [37, 43]], [[54, 23], [72, 23], [63, 43]]],
    deslocamento: [-.24, .271, .302],
  },
  {
    borda: [[35, 50], [50 - t, 50], [38, 57], [50, 76], [62, 57], [50 + t, 50], [65, 50], [100 - b, 88], [b, 88]],
    furos: [[[37, 65], [47, 85], [24, 85]], [[63, 65], [76, 85], [53, 85]]],
    deslocamento: [.219, -.291, -.198],
  },
  {
    borda: [[b, 88], [100 - b, 88], [93, 92], [7, 92]],
    furos: [], deslocamento: [0, -.802, .332],
  },
];

function pontos(caminho: Ponto[]) {
  return caminho.map(([x, y]) => new T.Vector2((x - 50) / 25, (50 - y) / 25));
}

export const montar = vitrine({ azimute: -.34, elevacao: .146, centro: 2.49, recorte: '#f6cd93' },
  ({ raiz, r, m }) => {
    const espessura = .295 + .239 * r();
    const metal = new T.Color(r() > .5 ? '#d7ad79' : '#c6cace');
    const pedra = new T.Color(r() > .5 ? '#484444' : '#37383d');
    const pecas = partes.map(({ borda, furos }) => {
      const forma = new T.Shape(pontos(borda));
      forma.holes = furos.map(furo => {
        const vertices = pontos(furo);
        return new T.Path(T.ShapeUtils.isClockWise(vertices) ? vertices.reverse() : vertices);
      });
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
        const tempo = 1 - T.MathUtils.smoothstep(acao, (3 - i) * .092, 1 - i * .092);
        const [x, y, z] = partes[i].deslocamento;
        peca.position.set(x * tempo, 2.504 + y * tempo, z * tempo - espessura / 2);
      });
      sombra.position.y = pecas[3].position.y - 1.689;
    };
  });

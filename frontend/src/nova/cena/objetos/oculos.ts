import * as T from 'three';
import { caixa, disco, giro, grupo, peca, torno, unir } from '../modelo';
import { vitrine } from '../vitrine';

export const montar = vitrine({ azimute: -.77, elevacao: .43, centro: .94, recorte: '#ff6a0a' },
  ({ raiz, r, m, guardar }) => {
    const w = 1.34 + r() * .151, h = .606 + r() * .062;
    const cor = r() < .5 ? '#ddd6c8' : '#999faa';
    const preto = '#202027', laranja = '#ff6a0a';
    const vidro = guardar(new T.MeshPhysicalMaterial({
      vertexColors: true, clearcoat: .86, clearcoatRoughness: .16, metalness: .37, roughness: .23,
    }));
    const camadas = Array.from({ length: 5 }, () => grupo(raiz, [0, .842, 0]));
    const [tira, espuma, lentes, placa, visor] = camadas;

    // Perfil comum a todas as camadas, com recorte nasal e curvatura nas têmporas.
    function carenagem(pai: T.Group, mat: T.Material, tinta: string, z: number, esp: number, escala: number, furos = false) {
      const forma = new T.Shape();
      forma.moveTo(-w, 0);
      forma.bezierCurveTo(-w, h * .98, -w * .87, h, 0, h);
      forma.bezierCurveTo(w * .87, h, w, h * .98, w, 0);
      forma.bezierCurveTo(w, -h * .96, w * .91, -h, w * .49, -h);
      forma.bezierCurveTo(w * .14, -h, .254, -h * .54, 0, -h * .54);
      forma.bezierCurveTo(-.254, -h * .54, -w * .14, -h, -w * .49, -h);
      forma.bezierCurveTo(-w * .91, -h, -w, -h * .96, -w, 0);
      if (furos) for (const lado of [-1, 1]) {
        const furo = new T.Path();
        furo.absarc(lado * .609, .038, .406, 0, Math.PI * 2, false);
        forma.holes.push(furo);
      }
      const bisel = Math.min(esp * .34, .05);
      const geo = new T.ExtrudeGeometry(forma, {
        depth: esp, bevelSize: bisel, bevelThickness: bisel, bevelSegments: 3, curveSegments: 8,
      });
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        p.setXYZ(i, x * escala, y * escala, p.getZ(i) - .217 * (x / w) ** 2 - .045 * (y / h) ** 2);
      }
      geo.computeVertexNormals();
      peca(pai, mat, tinta, geo, [0, 0, z]);
    }

    // Cinta posterior, fita superior e duas fivelas de ajuste.
    const faixa = torno([[1.24, -.152], [1.33, -.158], [1.35, -.13], [1.35, .13],
      [1.33, .158], [1.24, .152], [1.24, -.152]], 44, giro, Math.PI);
    faixa.scale(w / 1.319, 1, 1.13);
    peca(tira, m.pedra, '#38343a', faixa, [0, .043, -.608], [.179, 0, 0]);
    const arco = torno([[.964, -.165], [1.015, -.172], [1.029, -.147], [1.029, .147],
      [1.015, .172], [.964, .165], [.964, -.165]], 40, -Math.PI, Math.PI);
    arco.scale(.762, 1, .86);
    peca(tira, m.pedra, preto, arco, [0, .351, -1.251], [0, 0, -giro]);
    caixa(tira, m.metal, '#545158', [0, 1.125, -1.276], [.424, .081, .308]);
    for (const s of [-1, 1]) {
      caixa(tira, m.tinta, cor, [s * w, .025, -.542], [.128, .317, .642], .061);
      disco(tira, m.metal, '#636872', [s * (w + .077), .02, -.448], .136, .062, [0, 0, giro], 28);
      disco(tira, m.luz, laranja, [s * (w + .114), .02, -.448], .062, .015, [0, 0, giro], 24);
    }
    carenagem(espuma, m.pedra, '#332e31', -.438, .174, .984, true);
    carenagem(lentes, m.tinta, preto, -.174, .079, .96, true);
    for (const s of [-1, 1]) {
      const x = .589 * s;
      disco(lentes, m.metal, '#595661', [x, .03, -.128], .426, .133, [giro, 0, 0], 36);
      disco(lentes, m.tinta, '#080a10', [x, .03, -.127], .389, .144, [giro, 0, 0], 36);
      const lente = new T.SphereGeometry(.354, 32, 18);
      lente.scale(1, 1, .356);
      peca(lentes, vidro, '#334176', lente, [x, .03, -.121]);
    }
    carenagem(placa, m.tinta, '#124442', .031, .045, .92);
    for (const s of [-1, 1]) {
      for (let j = 0; j < 8; j++) {
        const x = s * (.299 + j * .104);
        const z = .09 - .217 * (x / w) ** 2;
        caixa(placa, m.metal, '#c4975f', [x, .07, z], [.023, .591, .015], .005);
        caixa(placa, m.metal, '#a79375', [x, .365, z], [.058, .076, .044], .007);
      }
      caixa(placa, m.tinta, preto, [s * .652, .073, .081], [.412, .374, .091]);
      caixa(placa, m.metal, '#756e70', [s * .652, .073, .132], [.249, .228, .019]);
    }
    carenagem(visor, m.tinta, cor, .183, .283, 1);
    carenagem(visor, m.luz, laranja, .494, .041, .968);
    carenagem(visor, vidro, '#24232d', .545, .09, .951);
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const x = s * w * .729, y = t * h * .491;
      const camera = grupo(visor, [x, y, .527], [-t * .074, s * .224, 0]);
      for (const [j, raio] of [.114, .088, .054].entries())
        disco(camera, j === 2 ? vidro : m.metal, ['#6a676b', '#101016', '#394567'][j],
          [0, 0, j * .021], raio, .034, [giro, 0, 0], 20);
      disco(camera, m.luz, '#b6d3ef', [-.012, .018, .062], .011, .005, [giro, 0, 0]);
    }
    caixa(visor, m.luz, laranja, [0, .437, .621], [.306, .024, .014]);
    camadas.forEach(unir);
    const sombra = grupo(raiz, [0, 0, -.506]);
    m.apoiar(sombra, [0, 0, 0], 5.02, 4.27);
    return acao => {
      camadas.forEach((camada, i) => camada.position.z = (i - 2) * .879 * acao);
      sombra.scale.z = 1 + acao * 1.22;
    };
  });

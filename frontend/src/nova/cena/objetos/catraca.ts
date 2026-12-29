import * as T from 'three';
import { caixa, disco, fio, giro, grupo, peca, serie, unir, type XYZ } from '../modelo';
import { vitrine } from '../vitrine';

export const montar = vitrine({ azimute: -.55, elevacao: .25, centro: 1.58, recorte: '#63efff' },
  ({ raiz, m, r, guardar }) => {
    const h = 2.16 + .24 * r(), largura = .82 + r() * .13;
    const grafite = r() < .5 ? '#474d54' : '#535459';
    const aco = '#a2acb3', preto = '#181b21', eixo = -.47;
    const pedestal = grupo(raiz, [eixo - largura / 2, 0, 0]);
    caixa(pedestal, m.metal, preto, [0, .064, 0], [largura + .22, .128, 1.16], .052);
    caixa(pedestal, m.metal, aco, [0, .145, 0], [largura + .088, .056, 1.03], .019);
    const corpo = caixa(pedestal, m.metal, grafite, [0, h / 2 + .08, 0], [largura, h - .16, .99], .088);
    const uv = corpo.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * .035);
    caixa(pedestal, m.tinta, preto, [0, h * .51, .493], [largura * .66, h * .8, .023], .011);
    caixa(pedestal, m.metal, '#303139', [0, h * .51, .507], [largura * .61, h * .78, .018]);
    serie(pedestal, m.tinta, '#11151b', [.348, .019, .012],
      Array.from({ length: 7 }, (_, i) => [0, .41 + i * .055, .519]));
    for (const s of [-1, 1]) {
      for (const z of [-.477, .477]) disco(pedestal, m.metal, aco, [s * largura * .49, .129, z], .039, .022, [0, 0, 0], 8);
      caixa(pedestal, m.metal, aco, [s * (largura / 2 - .095), h / 2, .482], [.022, h - .36, .031]);
    }
    caixa(pedestal, m.tinta, '#0f1419', [0, h + .036, 0], [largura + .038, .078, 1.016], .033);
    caixa(pedestal, m.metal, grafite, [0, h + .111, 0], [largura + .044, .094, 1.044], .039);
    disco(pedestal, m.metal, aco, [0, h + .24, -.138], .112, .255);
    const leitor = grupo(pedestal, [0, h + .721, -.106], [-.207, .14, 0]);
    caixa(leitor, m.metal, aco, [0, 0, 0], [.872, 1.125, .15], .069);
    caixa(leitor, m.tinta, '#0c121a', [0, 0, .068], [.842, 1.095, .082], .037);
    caixa(leitor, m.metal, '#0f2130', [0, -.038, .111], [.75, .867, .014]);
    for (const [i, raio] of [.077, .056, .031].entries())
      disco(leitor, m.metal, [aco, preto, '#517888'][i], [0, .462, .117 + .012 * i], raio, .024, [giro, 0, 0], 24);
    disco(leitor, m.luz, '#ccdfff', [-.013, .476, .158], .009, .008, [giro, 0, 0]);
    disco(leitor, m.tinta, '#222b30', [.18, .462, .113], .027, .016, [giro, 0, 0]);
    const indicador = guardar(m.luz.clone());
    peca(leitor, indicador, '#ffffff', new T.TorusGeometry(.292, .02, 8, 64), [0, -.022, .139]);
    caixa(leitor, indicador, '#ffffff', [0, -.415, .124], [.28, .017, .006]);
    caixa(pedestal, indicador, '#ffffff', [0, h + .032, .513], [largura * .77, .024, .011]);
    disco(pedestal, m.metal, aco, [largura / 2 + .045, 1.21, 0], .134, 1.453);
    for (const y of [.552, 1.845]) disco(pedestal, m.metal, '#363e46', [largura / 2 + .045, y, 0], .157, .11);
    const rosto = grupo(leitor, [0, -.02, .147]);
    const oval: XYZ[] = Array.from({ length: 21 }, (_, i) => {
      const a = i * Math.PI / 10;
      return [.103 * Math.sin(a), .041 + .127 * Math.cos(a), 0];
    });
    fio(rosto, m.luz, '#e6edee', oval, .011, 32);
    fio(rosto, m.luz, '#e6edee', [[-.163, -.158, 0], [0, -.113, 0], [.163, -.158, 0]], .012);
    for (const x of [-.041, .041]) disco(rosto, m.luz, '#e6edee', [x, .058, 0], .011, .011, [giro, 0, 0]);
    const ok = grupo(leitor, [0, -.02, .149]);
    fio(ok, indicador, '#ffffff', [[-.156, .002, 0], [-.054, -.101, 0], [.156, .12, 0]], .025, 12);
    // As expressões ficam fora do lote do pedestal para alternar sem remontar o leitor.
    raiz.attach(rosto);
    raiz.attach(ok);
    unir(rosto);
    unir(ok);
    unir(pedestal);
    const porta = grupo(raiz, [eixo + .045, 1.21, 0]);
    const comprimento = 1.75 + r() * .23;
    const vidro = guardar(new T.MeshStandardMaterial({
      vertexColors: true, roughness: .18, metalness: .34, transparent: true, opacity: .36, depthWrite: false,
    }));
    caixa(porta, vidro, '#8cbcc7', [comprimento / 2, 0, 0], [comprimento, 1.18, .056], .025);
    caixa(porta, m.metal, aco, [comprimento / 2, .6, 0], [comprimento, .135, .16], .052);
    caixa(porta, m.metal, '#526573', [comprimento / 2, -.56, 0], [comprimento, .068, .095]);
    caixa(porta, m.metal, aco, [comprimento - .026, 0, 0], [.052, 1.16, .08]);
    caixa(porta, indicador, '#ffffff', [comprimento * .84, .6, .082], [.294, .033, .012]);
    for (let i = 0; i < 3; i++) for (const s of [-1, 1])
      caixa(porta, m.tinta, '#c8dedf', [.671 + .246 * i, s * .086, .031], [.058, .25, .008], .004, [0, 0, s * .73]);
    unir(porta);
    m.apoiar(raiz, [pedestal.position.x, -.006, 0], 2.44, 2.22);
    m.apoiar(porta, [comprimento / 2, -1.215, 0], comprimento * 1.55, .85);
    const fechado = new T.Color('#ff5a4f'), aberto = new T.Color('#00d9e0');
    return acao => {
      porta.rotation.y = acao * giro;
      indicador.color.lerpColors(fechado, aberto, acao);
      rosto.visible = acao < .5;
      ok.visible = !rosto.visible;
    };
  });

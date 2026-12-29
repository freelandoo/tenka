import * as T from 'three';
import { caixa, disco, giro, grupo, peca, serie, unir } from '../modelo';
import { vitrine } from '../vitrine';

const paletas = [
  ['#241631', '#ff626a', '#ffc462', '#775aea'],
  ['#151a2e', '#00e4d4', '#ff9341', '#365dde'],
  ['#281521', '#fd6140', '#ffdd77', '#e83674'],
  ['#0e222c', '#b2f443', '#12dff8', '#297477'],
];

function jogo(canvas: HTMLCanvasElement | OffscreenCanvas, cores: string[], tipo: number, r: () => number) {
  const ctx = canvas.getContext('2d')!;
  const [noite, a, b, c] = cores;
  ctx.scale(canvas.width / 160, canvas.height / 120);
  function pintar(cor: string, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = cor;
    ctx.fillRect(x, y, w, h);
  }
  pintar(noite, 0, 0, 160, 120);
  for (let i = 0; i < 61; i++) pintar(i % 3 ? '#cdd5ed' : b, r() * 160, r() * 74, 1, 1);
  if (tipo === 0) {
    // Pista ao pôr do sol.
    for (let i = 0; i < 30; i++) {
      const raio = Math.sqrt(225 - (i - 15) ** 2);
      if (i < 16 || i % 3) pintar(i < 14 ? b : a, 79 - raio, 15 + i, raio * 2, 1);
    }
    for (let i = 0; i < 29; i++) {
      const h = 4 + r() * 18;
      pintar(c, i * 6, 52 - h, 5, h);
    }
    for (let y = 0; y < 68; y++) {
      const x = 80 + Math.sin(y * .07) * 8, w = 7 + y * .99;
      pintar('#313050', x - w, y + 52, 2 * w, 1);
      for (const s of [-1, 1]) pintar(a, x + s * w, y + 52, .8 + y * .045, 1);
      if (y % 13 < 7) pintar(b, x, y + 52, 1 + y * .024, 1);
    }
    pintar(c, 73, 86, 27, 14);
    pintar(a, 67, 93, 38, 11);
    for (const x of [68, 94]) {
      pintar(b, x, 95, 10, 4);
      pintar('#070917', x, 104, 9, 4);
    }
  } else if (tipo === 1) {
    for (let j = 0; j < 5; j++) for (let i = 0; i < 9; i++) {
      if (r() < .18) continue;
      pintar([a, b, c][j % 3], 9 + i * 16, 17 + j * 9, 14, 7);
      pintar('#ffffff66', 9 + i * 16, 17 + j * 9, 14, 1);
    }
    for (let i = 0; i < 6; i++) pintar(c, 41 + i * 5, 91 - i * 4, 2, 2);
    pintar(b, 70, 64, 6, 6);
    pintar(a, 24, 103, 45, 5);
  } else {
    for (let i = 0; i < 6; i++) {
      const h = 9 + r() * 23;
      pintar(c, 30 * i, 120 - h, 29, h);
      pintar(a, 30 * i, 120 - h, 29, 2);
    }
    for (const [x, y] of [[23, 58], [64, 31], [111, 53], [139, 23]]) {
      pintar(b, x - 7, y - 5, 14, 10);
      pintar(a, x - 4, y - 8, 8, 16);
    }
    for (let i = 0; i < 13; i++) pintar(i < 9 ? a : b, 65 - i, 66 + i, i * 2 + 1, 1);
    pintar('#ffefe2', 63, 48, 3, 12);
  }
  for (let i = 0; i < 3; i++) pintar(b, 7 + i * 7, 6, 5, 3);
  for (let i = 0; i < 120; i += 2) pintar('#09092142', 0, i, 160, .61);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.magFilter = T.NearestFilter;
  return tex;
}

export const montar = vitrine({ azimute: -.563, elevacao: .204, centro: 2.08, recorte: '#ff9c50' },
  ({ raiz, m, r, guardar, criarTextura, nivel, controles }) => {
    // O botão avança uma semente. Não repetir o mesmo jogo em cliques consecutivos.
    const edicao = controles.semente >>> 0;
    const paleta = paletas[edicao % paletas.length];
    const [fundo, a, b, c] = paleta;
    const w = .941 + r() * .115, h = 4.04 + r() * .284;
    const preto = '#17171d', aco = '#8f929a';
    const fixo = grupo(raiz);
    const neon = guardar(m.luz.clone());
    const arte = guardar(jogo(criarTextura(nivel === 'baixo' ? 256 : 512), paleta, edicao % 3, r));
    const tela = guardar(new T.MeshBasicMaterial({ map: arte, toneMapped: false, vertexColors: true }));
    const lateral = new T.Shape();
    lateral.moveTo(-.944, .126);
    lateral.lineTo(.728, .126);
    lateral.lineTo(.728, 1.52);
    lateral.lineTo(1.012, 1.789);
    lateral.lineTo(1.012, 1.969);
    lateral.lineTo(.39, 2.062);
    lateral.lineTo(.091, h - .669);
    lateral.lineTo(.535, h - .428);
    lateral.lineTo(.485, h);
    lateral.lineTo(-.788, h);
    lateral.lineTo(-.944, h - .167);
    lateral.closePath();
    const arteLateral = edicao % 3;
    for (const s of [-1, 1]) {
      const painel = grupo(fixo, [w * s, 0, 0], [0, -giro, 0]);
      for (const [i, tinta] of [a, fundo].entries()) {
        const geo = new T.ExtrudeGeometry(lateral, { depth: i ? .137 : .089, bevelSize: i ? .009 : .038,
          bevelThickness: .012, bevelSegments: 3 });
        peca(painel, m.tinta, tinta, geo, [0, 0, i ? -.0685 : -.0445]);
      }
      const faixa = grupo(painel, [0, 0, -s * .085]);
      const centro = -.405 + r() * .055;
      for (const [j, cor] of [c, a, b, fundo].entries()) {
        disco(faixa, m.tinta, cor, [centro, 2.951, -s * j * .009], .469 - j * .109, .011, [giro, 0, 0], 36);
      }
      for (let j = 0; j < 4; j++) {
        const cor = [c, a, b, c][j];
        const grafico = new T.Shape();
        const x = -.787 + j * .185;
        grafico.moveTo(x, .29);
        grafico.lineTo(x + .105, .29);
        grafico.lineTo(x + .675, 1.43 + arteLateral * .107);
        grafico.lineTo(x + .189, 2.342);
        grafico.lineTo(x + .029, 2.342);
        grafico.lineTo(x + .524, 1.43 + arteLateral * .107);
        grafico.closePath();
        peca(faixa, m.tinta, cor, new T.ExtrudeGeometry(grafico, { depth: .008, bevelSize: .004,
          bevelThickness: .002, bevelSegments: 1 }), [0, 0, -.004]);
      }
      for (const z of [-.73, .55]) disco(fixo, m.metal, preto, [s * w * .84, .075, z], .126, .146);
    }
    caixa(fixo, m.tinta, preto, [0, .85, -.102], [w * 2, 1.46, 1.624], .051);
    caixa(fixo, m.tinta, fundo, [0, h / 2, -.753], [w * 2, h - .326, .366]);
    caixa(fixo, m.metal, preto, [0, 1.675, .047], [w * 2, .323, 1.876], .037);
    caixa(fixo, m.tinta, fundo, [0, h - .114, -.151], [w * 2, .218, 1.261]);
    const marquise = grupo(fixo, [0, h - .235, .328], [-.1, 0, 0]);
    caixa(marquise, m.metal, preto, [0, 0, 0], [w * 2, .463, .414], .04);
    caixa(marquise, neon, a, [0, 0, .207], [w * 1.841, .34, .028]);
    for (const s of [-1, 1]) for (let j = 0; j < 4; j++)
      caixa(marquise, neon, j === 0 ? '#fff6cc' : b, [s * (.131 + .184 * j), 0, .228],
        [.097, .276, .012], .005, [0, 0, s * .38]);
    const monitor = grupo(fixo, [0, (h + 1.531) / 2, .132], [-.214, 0, 0]);
    caixa(monitor, m.tinta, preto, [0, 0, 0], [2 * w, h - 2.491, .365], .058);
    caixa(monitor, m.metal, '#373343', [0, 0, .186], [1.73, 1.327, .108], .051);
    const crt = new T.PlaneGeometry(1.597, 1.188, 24, 18);
    const p = crt.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, .048 * (1 - (p.getX(i) / .799) ** 2) * (1 - (p.getY(i) / .595) ** 2));
    peca(monitor, tela, '#ffffff', crt, [0, 0, .244]);
    const mesa = grupo(fixo, [0, 1.901, .557], [.119, 0, 0]);
    caixa(mesa, m.tinta, fundo, [0, 0, 0], [w * 2, .194, .932], .034);
    caixa(mesa, neon, a, [0, -.009, .466], [1.802, .042, .017]);
    disco(mesa, m.tinta, preto, [-.476, .124, .059], .196, .065);
    disco(mesa, m.metal, aco, [-.476, .289, .059], .046, .347);
    peca(mesa, m.tinta, a, new T.SphereGeometry(.14, 24, 16), [-.476, .492, .059]);
    for (let i = 0; i < 6; i++) {
      const x = .159 + (i % 3) * .224, z = .171 - Math.floor(i / 3) * .218 - x * .113;
      disco(mesa, m.metal, preto, [x, .114, z], .099, .036, [0, 0, 0], 24);
      disco(mesa, m.tinta, [a, b, c][i % 3], [x, .153, z], .081, .053, [0, 0, 0], 24);
    }
    caixa(fixo, m.metal, '#424048', [0, .998, .731], [.779, .738, .053]);
    caixa(fixo, m.tinta, preto, [0, .998, .768], [.716, .684, .036]);
    for (const s of [-1, 1]) {
      caixa(fixo, neon, a, [s * .153, 1.134, .799], [.161, .219, .042]);
      caixa(fixo, m.tinta, preto, [s * .153, 1.16, .824], [.034, .136, .017]);
    }
    serie(fixo, m.metal, '#797785', [.489, .021, .019], Array.from({ length: 5 }, (_, i) => [0, .811 + i * .041, .793]));
    unir(fixo);
    m.apoiar(raiz, [0, -.002, 0], 3.849, 3.177);
    return acao => {
      neon.color.setScalar(.104 + .896 * acao);
      tela.color.setScalar(acao * acao);
    };
  });

import * as T from 'three';
import { caixa, disco, fio, grupo, peca, unir } from '../modelo';
import { vitrine } from '../vitrine';

export const montar = vitrine({ azimute: -.58, elevacao: .52, centro: 1.58, recorte: '#ffd8ad' },
  ({ raiz, r, m, guardar, controles }) => {
    const base = grupo(raiz);
    const niveis = 3 + (controles.semente >>> 0) % 4, peDireito = .58 + r() * .075;
    const largura = 2.54 + r() * .46, fundo = 1.75 + r() * .36;
    const modulos = 4 + Math.floor(r() * 4), recuo = .19 + r() * .31;
    const lado = r() > .5 ? 1 : -1;
    const laje = ['#e6d9c3', '#f4ede0', '#d1c7ba'][Math.floor(r() * 3)];
    const bronze = r() > .5 ? '#af6c3a' : '#725044';
    const vidro = r() > .5 ? '#48636b' : '#264552';
    const jardim = ['#577451', '#8c9955', '#6f864b'];
    const cota = .442;
    caixa(base, m.madeira, '#955e3b', [0, .112, 0], [4.85, .224, 3.98], .057);
    caixa(base, m.metal, '#b28755', [0, .224, 0], [4.74, .032, 3.87], .014);
    for (let i = 0; i < 3; i++)
      caixa(base, m.pedra, ['#ac8e6e', '#d1bda0', '#c7ca98'][i], [-i * .044, .273 + .067 * i, -i * .036],
        [4.715 - i * .143, .067, 3.836 - i * .136], .021);
    caixa(base, m.pedra, '#fbf0d6', [0, cota, -.19], [largura + .31, .049, fundo + .33]);
    for (let j = 0; j < 5; j++) caixa(base, m.pedra, '#d7ccc0', [.1, cota + .014, 1.054 + j * .133], [.64, .038, .114]);
    caixa(base, m.metal, '#579caa', [-1.11, cota + .003, 1.328], [1.311, .022, .396]);
    for (const s of [-1, 1]) caixa(base, m.pedra, laje, [-1.11, .47, 1.328 + s * .217], [1.38, .062, .044]);

    function arvore(x: number, z: number, h: number) {
      const tronco = grupo(base, [x, cota, z]);
      tronco.scale.setScalar(h);
      disco(tronco, m.madeira, '#725035', [0, .34, 0], .042, .68);
      for (let i = 0; i < 3; i++) {
        const dx = (i - 1) * .128;
        const y = .66 + (i === 1 ? .226 : r() * .12);
        fio(tronco, m.madeira, '#876848', [[0, .28, 0], [dx * .64, .48, 0], [dx, y, 0]], .022, 4);
        const copa = new T.IcosahedronGeometry(.194, 1);
        const p = copa.attributes.position;
        for (let k = 0; k < p.count; k++) {
          const a = p.getX(k), b = p.getY(k), c = p.getZ(k);
          const f = 1 + .127 * Math.sin(42 * a + b * 25 + c * 19);
          p.setXYZ(k, a * f, b * f * 1.44, c * f);
        }
        copa.computeVertexNormals();
        peca(tronco, m.pedra, jardim[Math.floor(r() * 3)], copa, [dx, y, .046 * i]);
      }
    }
    for (const s of [-1, 1]) for (const z of [-1.29, -.34, .72])
      arvore(1.878 * s, z + .19 * r(), .56 + .41 * r());
    arvore(1.31, 1.32, .63);
    unir(base);

    const planta = grupo(raiz, [0, cota + .031, -.19]);
    const linha = (a: number, b: number, c: number, d: number, esp = .024) => {
      caixa(planta, m.tinta, '#384549', [(a + c) / 2, 0, (b + d) / 2],
        [Math.abs(c - a) + esp, .009, Math.abs(d - b) + esp]);
    };
    const w = largura / 2, z = fundo / 2;
    for (const s of [-1, 1]) {
      linha(-w, z * s, w, z * s, .04);
      linha(w * s, -z, w * s, z, .04);
      linha(s * .37, -z, s * .37, z * .46);
      linha(w * s, 0, s * .65, 0);
      linha(w * s * .64, 0, w * s * .64, -.51);
    }
    for (let i = 0; i < 10; i++) linha(-.31, -.78 + i * .104, .31, -.78 + i * .104, .014);
    unir(planta);
    const acesas = guardar(m.luz.clone());
    const andares: T.Group[] = [];
    for (let i = 0; i < niveis; i++) {
      const topo = i === niveis - 1;
      const corte = i >= Math.ceil(niveis / 2) ? recuo * (topo ? 1.5 : 1) : 0;
      const l = largura - corte, d = fundo - (topo ? .26 : 0);
      const andar = grupo(raiz, [lado * corte / 2, .47 + peDireito * i, -.19 - (topo ? .13 : 0)]);
      const a = peDireito;
      caixa(andar, m.pedra, laje, [0, .041, 0], [l + .076, .082, d + .114], .016);
      caixa(andar, m.metal, vidro, [0, a * .55, -.073], [l - .408, a * .89, d - .525], .028);
      const frente = d / 2 - .331, passo = (l - .395) / modulos;
      for (let j = 0; j < modulos; j++) {
        const x = (j - modulos / 2 + .5) * passo;
        caixa(andar, m.tinta, '#373b39', [x - passo / 2, a * .55, frente], [.027, a * .89, .042]);
        if (r() < .45 || (i === 0 && j === 1))
          caixa(andar, acesas, r() > .45 ? '#ffcf83' : '#f2aa51', [x, a * .537, frente + .009], [passo - .066, a * .727, .016]);
        if ((j + i % 2) % 3 === 0) for (const s of [-1, 0, 1])
          caixa(andar, m.tinta, bronze, [x + s * .074, .55 * a, frente + .084], [.029, a * .91, .145], .008, [0, .32, 0]);
      }
      for (const s of [-1, 1]) {
        for (let j = 0; j < 6; j++)
          caixa(andar, m.tinta, j % 2 ? bronze : '#554d43', [s * (l / 2 - .18), a * .546, -.61 + j * .212],
            [.139, a * .893, .037], .009, [0, -.29, 0]);
        caixa(andar, m.pedra, laje, [s * (l / 2 - .139), a * .54, -d * .39], [.157, a * .91, .316]);
      }
      if (i > 0) {
        caixa(andar, m.metal, '#969b92', [0, .291, d / 2], [l, .029, .032]);
        for (let j = 0; j <= modulos; j++)
          caixa(andar, m.metal, '#80786a', [l * (j / modulos - .5), .18, d / 2], [.019, .22, .023]);
      } else {
        caixa(andar, m.tinta, bronze, [0, a - .085, d / 2], [1.03, .067, .538]);
      }
      if (topo) {
        caixa(andar, m.pedra, laje, [0, a + .043, 0], [l + .149, .104, d + .177]);
        caixa(andar, m.pedra, '#b3a99b', [-.256, a + .21, -.18], [l * .51, .284, d * .55]);
        for (let j = 0; j < 6; j++)
          caixa(andar, m.tinta, bronze, [-.74 + j * .193, a + .381, -.18], [.079, .071, d * .605]);
      }
      unir(andar);
      andares.push(andar);
    }
    m.apoiar(raiz, [0, -.005, 0], 7.68, 6.62);
    return acao => {
      planta.visible = acao * niveis < .15;
      andares.forEach((andar, i) => {
        const t = T.MathUtils.smoothstep(acao * niveis - i, 0, 1);
        andar.visible = t > 0;
        andar.scale.y = Math.max(.001, t);
      });
      acesas.color.setScalar(.083 + .917 * T.MathUtils.smoothstep(acao, .82, 1));
    };
  });

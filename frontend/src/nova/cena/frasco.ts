import type { CriarTextura } from './protocolo';
import * as T from 'three';
import { CORES } from '../contrato';
import { sorteio } from './sorteio';

const vermelho = CORES.studios.cor;

export function desenho(semente: number) {
  const r = sorteio(semente);
  // Famílias acopladas: corpo baixo pede ombro mais amplo e tampa curta.
  const familia = Math.floor(r() * 3);
  const raio = [.86, .72, .79][familia] + r() * .064;
  const h = [2.43, 2.94, 2.69][familia] + r() * .2;
  const bocal = raio * ([.56, .37, .46][familia] + r() * .071);
  const ombro = h * ([.58, .67, .51][familia] + r() * .056);
  const tampa = h * (.154 + r() * .053);
  const base = raio * (.81 + r() * .16);
  const perfil = [[0, 0], [base * .88, 0], [base * .955, .022], [base, .087], [base * 1.012, .19],
  [raio * .996, ombro * .78], [raio, ombro]];
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    const f = t * t * (3 - 2 * t);
    perfil.push([raio + (bocal - raio) * f, ombro + t * (h - ombro - .091)]);
  }
  perfil.push([bocal, h], [0, h]);
  const paletas = [
    ['#f0caa0', '#511d32', '#be6443'], ['#ebdfc9', '#273c46', '#d58a71'],
    ['#f1a676', '#592437', '#ffe4bf'], ['#fae0b7', '#361d23', '#c17258'],
  ];
  return {
    perfil, raio, bocal, h, tampa, caixaH: h + tampa + .13, caixaW: raio * 2 + .24,
    cores: paletas[Math.floor(r() * paletas.length)], fase: r(), estampa: Math.floor(r() * 3)
  };
}
type Design = ReturnType<typeof desenho>;

export function imprimir(d: Design, lado: number, criarTextura: CriarTextura) {
  const canvas = criarTextura(lado);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(lado, lado);
  const [papel, vinho, terracota] = d.cores;
  ctx.fillStyle = papel;
  ctx.fillRect(0, 0, 1, 1);
  const circulo = (x: number, y: number, r: number, cor: string) => {
    ctx.fillStyle = cor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const f = d.fase;
  if (d.estampa === 0) {
    circulo(.92, .018, .365, vinho);
    circulo(-.031, .533, .395, terracota);
    for (const [i, cor] of [vermelho, papel, vinho, terracota].entries()) {
      const y = .57 + i * .167;
      ctx.beginPath();
      ctx.moveTo(-.1, y + .2);
      ctx.bezierCurveTo(.382, y + .246, .52, y - .34 * f, 1.1, y - .254);
      ctx.lineTo(1.1, 1.4); ctx.lineTo(-.1, 1.4); ctx.closePath();
      ctx.fillStyle = cor; ctx.fill();
    }
  } else if (d.estampa === 1) {
    circulo(.218 + f * .16, .21, .134, vermelho);
    for (const [i, cor] of [vinho, terracota, papel, vermelho].entries()) {
      const x = .54 + .058 * i, y = .8 + i * .062;
      circulo(x, y, .465 - .048 * i, cor);
      ctx.fillStyle = cor;
      ctx.fillRect(x - .465 + .048 * i, y, .93 - .096 * i, 1);
    }
  } else {
    ctx.translate(.5, .5);
    ctx.rotate(-.35 - .46 * f);
    for (const [i, cor] of [vinho, vermelho, terracota, vinho].entries()) {
      ctx.fillStyle = cor;
      ctx.beginPath();
      ctx.roundRect(-.95 + i * .19, -.409 + i * .248, 1.5, .211, .105);
      ctx.fill();
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

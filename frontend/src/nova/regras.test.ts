import { describe, expect, it } from 'vitest';

/** O que a skill `tenka-frontend` exige e dá para conferir lendo o código. */
const arquivos = Object.entries(
  import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
).filter(([caminho]) => !caminho.includes('.test.'));

const quem = (regra: RegExp, onde = (_: string) => true) =>
  arquivos.filter(([caminho, texto]) => onde(caminho) && regra.test(texto)).map(([caminho]) => caminho);

describe('regras do visual novo', () => {
  it('three só dentro de cena/', () => {
    expect(arquivos.length).toBeGreaterThan(40);
    expect(quem(/from ['"]three/, (c) => !c.startsWith('./cena/'))).toEqual([]);
  });
  it('preço nunca é digitado: vem de pricing/plans.ts', () => {
    expect(quem(/R\$(\s|&nbsp;)*\d/)).toEqual([]);
  });
  it('nada do visual antigo', () => {
    expect(quem(/from ['"][^'"]*(\/tabloid\/|\/components\/hero|TenkaSymbol|\/pages\/(Home|Games|Multimidia|Desenvolvimento|Sobre|Precos|Contact|Service|Case|Guide|Projetos)Page)/)).toEqual([]);
  });
});

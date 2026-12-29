import { expect, it } from 'vitest';
import { ROUTES } from '../seo/routes';
import { novo } from './Elo';

it('leva para a página nova só o que foi refeito', () => {
  expect(novo('/')).toBe('/novo');
  expect(novo('/contato?divisao=tech')).toBe('/novo/contato?divisao=tech');
  expect(novo('/tech/sites')).toBe('/novo/tech/sites');
  expect(novo('/projetos/meu-mundo')).toBe('/novo/projetos/meu-mundo');
  expect(novo('/loja')).toBe('/loja');
  expect(novo('/techno')).toBe('/techno');
});

it('toda página pública tem versão nova, menos loja e legais', () => {
  const antigas = ROUTES.map((r) => r.path).filter((p) => novo(p) === p);
  expect(antigas.sort()).toEqual(['/loja', '/politica-de-privacidade']);
});

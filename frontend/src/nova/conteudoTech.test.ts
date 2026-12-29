import { expect, it } from 'vitest';
import { routeFor } from '../seo/routes';
import { caseBySlug } from '../cases';
import { DUVIDAS, FRENTES } from './conteudoTech';

it('acha as dúvidas publicadas; mudar a pergunta na página de serviço quebra aqui', () => {
  expect(DUVIDAS).toHaveLength(5);
});

it('aponta para serviços e projetos que existem', () => {
  for (const f of FRENTES) expect(routeFor(f.rota)?.path).toBe(f.rota);
  expect(caseBySlug('sistema-coliseu')).toBeTruthy();
  expect(caseBySlug('vivaar-climatizacao')).toBeTruthy();
});

import { describe, expect, it } from 'vitest';
import { ORIGINS, PLAN_CODES, channelOf, originFor, originLabel, siteWhatsappUrl } from './waOrigin';

// O mesmo formato que backend/src/whatsapp/siteOrigin.ts lê.
const BACKEND_FORMAT = /\[([A-Z]\d{2})(?:-([BASIRD]))?\]/;

describe('origem do WhatsApp', () => {
  it('não repete código e todo código tem nome no painel', () => {
    const codes = [...ORIGINS.map((o) => o.code), ...Object.values(PLAN_CODES)];
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(originLabel(code), code).not.toBe(code);
  });

  it('gera o formato que o backend lê', () => {
    for (const origin of ORIGINS) {
      const text = new URL(siteWhatsappUrl(origin)).searchParams.get('text')!;
      expect(BACKEND_FORMAT.exec(text)?.[1], text).toBe(origin.code);
    }
  });

  it('usa a página exata e, sem ela, a seção', () => {
    expect(originFor('/tech/sites/climatizacao').code).toBe('N01');
    expect(originFor('/precos/').code).toBe('P00');
    expect(originFor('/projetos/hidrovap').code).toBe('C00');
    expect(originFor('/tech/aplicativos').code).toBe('D00');
    expect(originFor('/technologia').code).toBe('X00');
  });

  it('separa os canais sem chamar de busca o que não é', () => {
    const at = (search: string, referrer = '') => channelOf(search, referrer, 'www.tenkagroup.com.br');
    expect(at('', 'https://www.google.com/')).toBe('B');
    expect(at('', 'https://www.google.com.br/')).toBe('B');
    expect(at('?gclid=x', 'https://www.google.com/')).toBe('A');
    expect(at('', 'https://gemini.google.com/')).toBe('I');
    expect(at('', 'https://l.instagram.com/')).toBe('S');
    expect(at('', 'https://hidrovap.com.br/')).toBe('R');
    expect(at('', 'https://www.tenkagroup.com.br/precos')).toBe('');
    expect(at('', 'https://notgoogle.com.evil.com/')).toBe('R');
    expect(at('')).toBe('D');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInstance, EvolutionError, type EvolutionConfig } from './evolution';
import { processWhatsappEvent } from './ingest';
import { env } from '../env';

afterEach(() => vi.unstubAllGlobals());

describe('Evolution compartilhada entre aplicativos', () => {
  it('não adota instância que já existe nem altera o webhook dela', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 409,
      json: async () => ({ message: 'already exists' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const cfg: EvolutionConfig = {
      url: 'https://evolution.example',
      apiKey: 'test-key',
      instance: 'tenka',
      webhookUrl: 'https://tenka.example/webhooks/whatsapp',
      webhookSecret: 'test-secret',
    };

    await expect(createInstance(cfg, 'fun')).rejects.toMatchObject({
      status: 409,
    } satisfies Partial<EvolutionError>);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://evolution.example/instance/create');
  });

  it('ignora evento de outra instância antes de acessar o banco', async () => {
    const result = await processWhatsappEvent({
      event: 'messages.upsert',
      instance: `${env.evolutionInstance}-outro-app`,
      data: {},
    });
    expect(result).toEqual({ kind: 'ignored', reason: 'instância diferente da configurada' });
  });
});

import type { Motor } from './motor';
import type { CriarTextura, Entrada, Saida } from './protocolo';

const carregar = {
  group: () => import('./group'),
  tech: () => import('./tech'),
  studios: () => import('./studios'),
  games: () => import('./games'),
  catraca: () => import('./objetos/catraca'),
  maquete: () => import('./objetos/maquete'),
  oculos: () => import('./objetos/oculos'),
  fliperama: () => import('./objetos/fliperama'),
  simbolo: () => import('./objetos/simbolo'),
};

// A montagem, o cancelamento e o descarte são os mesmos nos dois ambientes.
export function executor(enviar: (saida: Saida) => void, criarTextura: CriarTextura) {
  const vida = new AbortController();
  let motor: Motor | undefined;
  let montagem: Promise<void> | undefined;
  let pausada = false;

  async function montarCena(msg: Extract<Entrada, { tipo: 'criar' }>) {
    const { opcoes, canvas, medidas } = msg;
    try {
      const [{ iniciar }, { montar }] = await Promise.all([import('./motor'), carregar[opcoes.divisao]()]);
      vida.signal.throwIfAborted();
      motor = await iniciar({
        canvas, medidas, criarTextura, sinal: vida.signal,
        aoQuadro: estatisticas => enviar({ tipo: 'quadro', estatisticas }),
      }, { ...opcoes, aoEvento: evento => enviar({ tipo: 'evento', evento }) }, montar);
      if (vida.signal.aborted) return;
      motor.pausar(pausada);
      enviar({ tipo: 'quadro', estatisticas: motor.estatisticas() });
    } catch (erro) {
      if (!vida.signal.aborted) enviar({ tipo: 'falha', motivo: String(erro) });
    }
  }

  let inicial: Extract<Entrada, { tipo: 'criar' }> | undefined;
  return (msg: Entrada) => {
    if (vida.signal.aborted) return;
    switch (msg.tipo) {
      case 'criar':
        inicial = msg;
        montagem = montarCena(msg);
        break;
      case 'definir': motor?.definir(msg.parcial); break;
      case 'pausar':
        pausada = msg.pausada;
        motor?.pausar(pausada);
        break;
      case 'redimensionar':
        if (motor) motor.redimensionar(msg.medidas);
        else if (inicial) Object.assign(inicial.medidas, msg.medidas);
        break;
      case 'ponteiro': motor?.ponteiro(msg.dados); break;
      case 'destruir':
        vida.abort();
        void Promise.resolve(montagem).then(() => {
          motor?.destruir();
          enviar({ tipo: 'destruida' });
        });
        break;
    }
  };
}

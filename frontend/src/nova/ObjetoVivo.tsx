import { useState } from 'react';
import Palco from './Palco';
import { CONTROLES_INICIAIS, type Controles, type Objeto } from './contrato';

type Acao = { tipo: 'botao'; ligar: string; desligar: string } | { tipo: 'faixa'; rotulo: string; de: string; ate: string };

/** O que cada objeto faz, em palavras de quem visita. `inicio` é a pose da imagem estática. */
export const OBJETOS: Record<Objeto, { nome: string; inicio: number; acao: Acao; outro?: string }> = {
  catraca: { nome: 'catraca', inicio: 0, acao: { tipo: 'botao', ligar: 'Reconhecer o aluno', desligar: 'Fechar a catraca' } },
  maquete: { nome: 'maquete', inicio: 1, acao: { tipo: 'faixa', rotulo: 'Etapa da obra', de: 'Terreno', ate: 'Pronto' }, outro: 'Gerar outro prédio' },
  oculos: { nome: 'óculos', inicio: 0, acao: { tipo: 'faixa', rotulo: 'Abrir os óculos', de: 'Montado', ate: 'Por dentro' } },
  fliperama: { nome: 'fliperama', inicio: 1, acao: { tipo: 'botao', ligar: 'Ligar', desligar: 'Desligar' }, outro: 'Trocar o jogo' },
  simbolo: { nome: 'símbolo da Tenka', inicio: 1, acao: { tipo: 'botao', ligar: 'Montar', desligar: 'Desmontar' } },
};

const nada = () => {};

/** Um objeto 3D que gira com o arrasto (ou as setas) e tem uma ação. Só existe perto da tela. */
export default function ObjetoVivo({ objeto }: { objeto: Objeto }) {
  const { nome, inicio, acao, outro } = OBJETOS[objeto];
  const [controles, setControles] = useState<Controles>({ ...CONTROLES_INICIAIS, acao: inicio });
  const [pronta, setPronta] = useState(false);
  const definir = (p: Partial<Controles>) => setControles((c) => ({ ...c, ...p }));

  return (
    <div className="nv-objeto" data-objeto={objeto}>
      <div className="nv-moldura">
        <Palco divisao={objeto} controles={controles} aoEvento={nada} aoFicarPronta={setPronta} soPerto />
        {pronta && (
          <input
            className="nv-giro"
            type="range"
            min={-50}
            max={50}
            value={Math.round(controles.giro * 100)}
            aria-label={`Girar: ${nome}`}
            aria-valuetext={`${Math.round(controles.giro * 360)} graus`}
            onChange={(e) => definir({ giro: Number(e.target.value) / 100 })}
          />
        )}
      </div>
      <div className="nv-controles">
        {pronta && (
          <>
            {acao.tipo === 'botao' ? (
              <button type="button" className="nv-secundario" onClick={() => definir({ acao: controles.acao ? 0 : 1 })}>
                {controles.acao ? acao.desligar : acao.ligar}
              </button>
            ) : (
              <label className="nv-faixa">
                <span aria-hidden="true">{acao.de}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(controles.acao * 100)}
                  aria-label={acao.rotulo}
                  onChange={(e) => definir({ acao: Number(e.target.value) / 100 })}
                />
                <span aria-hidden="true">{acao.ate}</span>
              </label>
            )}
            {outro && (
              <button type="button" className="nv-secundario" onClick={() => definir({ semente: controles.semente + 1 })}>{outro}</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

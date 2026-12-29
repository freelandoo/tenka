import { METHOD } from '../data/positioning';
import { WORKS } from '../works';
import { Final, Passos } from './Blocos';
import Elo from './Elo';
import Obras from './Obras';
import ObjetoVivo from './ObjetoVivo';

const VITRINE = ['coliseu', 'innovation', 'mm-jetpack', 'vivaar', 'hidrovap', 'evo'];
const obras = VITRINE.map((id) => WORKS.find((w) => w.id === id)!);

export default function GroupSecoes() {
  return (
    <>
      <section className="nt-secao">
        <div className="nt-cabeca">
          <h2>O que já saiu daqui.</h2>
          <Elo para="/projetos" className="nv-link">Ver todos os projetos</Elo>
        </div>
        <Obras itens={obras} />
      </section>

      <section className="nt-secao nt-escura nt-grupo">
        <div className="nt-duo nt-duo--objeto">
          <div>
            <h2>Três áreas, uma conversa só.</h2>
            <p>
              Um lançamento pede 3D, uma página rápida e, às vezes, um jogo. Normalmente são três fornecedores e três
              prazos. Aqui é a mesma equipe, do primeiro desenho ao que vai para o ar.
            </p>
            <Elo para="/sobre" className="nv-link">Conhecer a Tenka</Elo>
          </div>
          <ObjetoVivo objeto="simbolo" />
        </div>
      </section>

      <Passos titulo="Como a gente trabalha." itens={METHOD} />
      <Final rota="/" titulo="O que você quer colocar no mundo?" />
    </>
  );
}

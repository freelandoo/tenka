import Casca from '../Casca';
import Elo from '../Elo';
import { Topo } from './Interna';

export default function NaoAchou() {
  return (
    <Casca divisao="group" titulo="Página não encontrada">
      <Topo
        titulo="Esta página não existe."
        texto="O endereço pode ter mudado. O início e os projetos continuam no lugar."
        acoes={<><Elo para="/" className="nv-botao">Ir para o início</Elo><Elo para="/projetos" className="nv-link">Ver projetos</Elo></>}
      />
    </Casca>
  );
}

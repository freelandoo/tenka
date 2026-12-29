import Elo from '../nova/Elo';
import Logo from '../nova/Logo';

/** Topo das páginas de pagamento: só a marca, para nada disputar com o pagamento. */
export default function TabloidHeader() {
  return (
    <header className="lj-topo">
      <Elo para="/"><Logo divisao="group" /></Elo>
    </header>
  );
}

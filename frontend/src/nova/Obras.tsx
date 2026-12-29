import type { Work } from '../works';
import Elo from './Elo';

/** Grade de projetos reais. O cartão leva aos bastidores; sem eles, ao projeto no ar. */
export default function Obras({ itens }: { itens: Work[] }) {
  return (
    <ul className="nt-obras">
      {itens.map((o) => (
        <li key={o.id}>
          <Elo para={o.making ?? o.href}>
            <img src={o.poster} alt="" width={960} height={600} loading="lazy" decoding="async" />
            <strong>{o.name}</strong>
            <span>{o.kind}</span>
          </Elo>
        </li>
      ))}
    </ul>
  );
}

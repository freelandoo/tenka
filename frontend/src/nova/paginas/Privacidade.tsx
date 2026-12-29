import { POLICY_REVIEWED_AT, POLICY_SECTIONS } from '../../seo/legal';
import Casca from '../Casca';
import { Bloco, Itens, Topo } from './Interna';

const REVISAO = new Date(`${POLICY_REVIEWED_AT}T12:00`).toLocaleDateString('pt-BR', { dateStyle: 'long' });

export default function Privacidade() {
  return (
    <Casca divisao="group">
      <Topo titulo="Política de privacidade" texto={`Última revisão: ${REVISAO}.`} />
      {POLICY_SECTIONS.map((s) => (
        <Bloco key={s.title} titulo={s.title}>
          {s.body?.map((p) => <p key={p}>{p}</p>)}
          {s.items && <Itens itens={s.items.map((i) => ({ title: i.term, body: i.detail }))} />}
        </Bloco>
      ))}
    </Casca>
  );
}

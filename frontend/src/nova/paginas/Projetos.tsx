import { useState } from 'react';
import { WORKS } from '../../works';
import { Final } from '../Blocos';
import Casca from '../Casca';
import Obras from '../Obras';
import Opcoes from '../Opcoes';
import { DIVISOES } from '../conteudo';
import { Topo } from './Interna';

const FILTROS = [{ id: null, nome: 'Todos' }, ...DIVISOES.map((d) => ({ id: d.id, nome: d.nome.replace('Tenka ', '') }))];

export default function Projetos() {
  const [filtro, setFiltro] = useState(0);
  const { id } = FILTROS[filtro];
  return (
    <Casca divisao="group" titulo="Projetos">
      <Topo titulo="Projetos que dá para abrir." texto="Sites, sistemas, embalagens e jogos feitos aqui. Escolha um para ver como foi construído." />
      <section className="nt-secao nt-colada">
        <Opcoes legenda="Mostrar" itens={FILTROS.map((f) => f.nome)} ativo={filtro} escolher={setFiltro} />
        <Obras itens={WORKS.filter((w) => !id || w.division === id)} />
      </section>
      <Final rota="/projetos" titulo="O próximo pode ser o seu." />
    </Casca>
  );
}

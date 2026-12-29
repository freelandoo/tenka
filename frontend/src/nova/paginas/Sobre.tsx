import { AUDIENCE_PATHS, BENEFITS, METHOD } from '../../data/positioning';
import { routeFor } from '../../seo/routes';
import { Duvidas, Final, Passos, Servicos } from '../Blocos';
import Casca from '../Casca';
import ObjetoVivo from '../ObjetoVivo';
import { Atalhos, Bloco, Itens, Topo } from './Interna';

export default function Sobre() {
  return (
    <Casca divisao="group" titulo="Sobre">
      <Topo
        titulo="Uma equipe para o projeto inteiro."
        texto="A Tenka cria jogos, 3D, marcas, sites e sistemas. Trabalhamos de São Paulo para empresas de todo o Brasil."
        midia={<ObjetoVivo objeto="simbolo" />}
      />
      <Servicos
        titulo="As três divisões."
        itens={[
          { nome: 'Tenka Tech', texto: 'Sites, sistemas, aplicativos e automações.', rota: '/tech' },
          { nome: 'Tenka Studios', texto: '3D, visualização e identidade de marca.', rota: '/studios' },
          { nome: 'Tenka Games', texto: 'Jogos, experiências interativas e treinamentos em realidade virtual.', rota: '/games' },
        ]}
      />
      <Bloco titulo="Por que um grupo, e não três fornecedores.">
        <p className="nt-grande">
          Uma ativação em realidade virtual precisa de modelagem 3D. Um lançamento precisa de mockup, campanha e uma página
          rápida. Normalmente são três contratos e três cronogramas. Aqui, as três divisões têm a mesma direção e o mesmo
          padrão de entrega.
        </p>
      </Bloco>
      <Bloco titulo="O que você pode esperar."><Itens itens={BENEFITS} /></Bloco>
      <Passos titulo="Como trabalhamos." itens={METHOD} />
      {AUDIENCE_PATHS.map((a) => (
        <Bloco key={a.id} titulo={`${a.label}.`}><p className="nt-grande">{a.body}</p><Atalhos itens={a.links} /></Bloco>
      ))}
      <Bloco titulo="Perguntas."><Duvidas itens={routeFor('/sobre')?.faq ?? []} /></Bloco>
      <Final rota="/sobre" titulo="Realize seu desejo." />
    </Casca>
  );
}

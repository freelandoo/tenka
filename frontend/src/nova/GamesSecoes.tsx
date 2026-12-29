import { Final, Imagens, Servicos, Video } from './Blocos';
import Elo from './Elo';
import ObjetoVivo from './ObjetoVivo';

const VR = '/games/treinamento-em-realidade-virtual';
const MM = '/portfolio/works/games';

export default function GamesSecoes() {
  return (
    <>
      <section className="nt-secao">
        <div className="nt-duo nt-duo--objeto">
          <div>
            <h2>Erre aqui, acerte lá fora.</h2>
            <p>
              Em realidade virtual, a equipe repete uma situação de risco quantas vezes precisar. A simulação apoia o
              treinamento; a parte legal continua com a sua empresa e o profissional habilitado.
            </p>
            <ul className="nt-atalhos">
              <li><Elo para={`${VR}/nr-35-trabalho-em-altura`}>Trabalho em altura</Elo></li>
              <li><Elo para={`${VR}/nr-33-espaco-confinado`}>Espaço confinado</Elo></li>
              <li><Elo para={`${VR}/nr-10-seguranca-em-eletricidade`}>Eletricidade</Elo></li>
            </ul>
            <Elo para={VR} className="nv-link">Treinamento em realidade virtual</Elo>
          </div>
          <ObjetoVivo objeto="oculos" />
        </div>
      </section>

      <section className="nt-secao nt-faixa-cor">
        <div className="nt-duo nt-duo--objeto nt-duo--inverso">
          <ObjetoVivo objeto="fliperama" />
          <div>
            <h2>Abra a embalagem, entre no jogo.</h2>
            <p>
              No jogo da Innovation Week, o produto é o poder: o astronauta pega o pote e voa duas vezes mais rápido. Abre
              pelo QR, no celular, com ranking ao vivo do evento.
            </p>
            <div className="nv-acoes">
              <Elo para="/innovation-week/jogo" className="nv-botao">Jogar agora</Elo>
              <Elo para="/projetos/astronaut-jetpack" className="nv-link">Ver como fizemos</Elo>
            </div>
          </div>
        </div>
      </section>

      <section className="nt-secao">
        <div className="nt-cabeca">
          <h2>Um mundo aberto dentro do navegador.</h2>
          <p>
            O Meu Mundo roda no navegador do celular, com vários jogadores, seis Domínios e um chefão em cada um. Está em
            testes fechados.
          </p>
        </div>
        <Imagens
          className="nt-imagens--mundo"
          itens={[
            { src: `${MM}/mm-jetpack-floresta.webp`, alt: 'Corrida de jetpack em uma floresta que brilha', caption: 'Jetpack na floresta' },
            { src: `${MM}/mm-jetpack-artico.webp`, alt: 'Corrida de jetpack entre blocos de gelo', caption: 'Jetpack no ártico' },
            { src: `${MM}/mm-golem-vulcao.webp`, alt: 'Golem de pedra no vulcão', caption: 'O Golem do vulcão' },
          ]}
        />
        <Elo para="/projetos/meu-mundo" className="nv-link">Ver como fazemos o Meu Mundo</Elo>
      </section>

      <section className="nt-secao nt-evo">
        <div className="nt-duo nt-duo--largo">
          <Video arquivo="/portfolio/games/evo/selecao" descricao="Tela de seleção de personagens do EVO Brazil" />
          <div>
            <h2>Criar, treinar, evoluir, lutar.</h2>
            <p>No EVO Brazil, cada golpe nasce em código e é medido antes de entrar no combate. Web e Android, do mesmo projeto.</p>
            <Elo para="/projetos/evo-brazil" className="nv-link">Ver como fazemos o EVO Brazil</Elo>
          </div>
        </div>
      </section>

      <Servicos
        titulo="O que a Games faz."
        itens={[
          { nome: 'Treinamento em VR', texto: 'A equipe pratica a situação de risco em segurança.', rota: VR },
          { nome: 'Jogo de marca', texto: 'O seu produto vira a regra do jogo.', rota: '/games/advergame-e-gamificacao' },
          { nome: 'Ativação em evento', texto: 'Uma experiência jogável para o seu estande.', rota: '/games/ativacao-de-marca-em-realidade-virtual' },
          { nome: 'Jogos para celular', texto: 'Do protótipo à publicação nas lojas.', rota: '/games/jogos-mobile' },
        ]}
      />
      <Final rota="/games" divisao="games" titulo="Que jogo só a sua marca pode ter?" />
    </>
  );
}

import { Final, Imagens, Servicos, Video } from './Blocos';
import Elo from './Elo';
import ObjetoVivo from './ObjetoVivo';

const S = '/portfolio/studios';
const L = '/portfolio/games/lab';

export default function StudiosSecoes() {
  return (
    <>
      <section className="nt-secao">
        <div className="nt-duo nt-duo--objeto nt-duo--inverso">
          <ObjetoVivo objeto="maquete" />
          <div>
            <h2>Veja o prédio pronto antes da obra.</h2>
            <p>
              Suba andar por andar, gire e gere outra versão. Na maquete digital, mudar uma varanda leva um clique; na
              obra, leva uma parede.
            </p>
            <Elo para="/studios/maquete-eletronica-3d" className="nv-link">Maquete eletrônica 3D</Elo>
          </div>
        </div>
      </section>

      <section className="nt-secao nt-escura nt-innovation">
        <div className="nt-cabeca">
          <h2>O rótulo que abre um mundo.</h2>
          <p>
            Para a Innovation Week, a embalagem ganhou identidade digital. O QR do rótulo leva a uma experiência em 3D e,
            dentro dela, a um jogo com o mesmo astronauta.
          </p>
        </div>
        <Video arquivo="/portfolio/works/studios/innovation" descricao="Experiência da Innovation Week: o astronauta e o rótulo dentro de um portal vermelho" />
        <Imagens
          itens={[
            { src: `${S}/rotulo-superficie.webp`, alt: 'Rótulo da Innovation Week aberto, de frente', caption: 'A superfície' },
            { src: `${S}/rotulo-camadas.webp`, alt: 'O mesmo rótulo separado em camadas', caption: 'As camadas' },
            { src: `${S}/rotulo-qr.webp`, alt: 'Detalhe do QR impresso no rótulo', caption: 'A entrada' },
          ]}
        />
        <Elo para="/innovation-week" className="nv-link">Abrir a experiência</Elo>
      </section>

      <section className="nt-secao">
        <div className="nt-cabeca">
          <h2>Do retrato ao personagem em 3D.</h2>
          <p>O Cat demon, do jogo EVO Brazil, passou por retrato, folha de modelo e escultura antes do primeiro golpe.</p>
        </div>
        <Imagens
          className="nt-imagens--altas"
          itens={[
            { src: `${L}/retrato-catdemon.webp`, alt: 'Retrato do Cat demon com capuz de dragão vermelho', caption: 'Retrato' },
            { src: `${L}/sheet-full.webp`, alt: 'Cat demon de corpo inteiro, de frente', caption: 'Folha de modelo' },
            { src: `${L}/thumb-catdemon-baby.webp`, alt: 'Cat demon filhote em 3D', caption: 'Modelo 3D' },
          ]}
        />
        <Elo para="/projetos/evo-brazil" className="nv-link">Ver como fazemos o EVO Brazil</Elo>
      </section>

      <section className="nt-secao nt-escura nt-casaviews">
        <div className="nt-duo nt-duo--largo">
          <Video arquivo="/portfolio/works/studios/casaviews" descricao="Apresentação Casa Views e Indemetal dentro de um portal rosa" />
          <div>
            <h2>A coleção apresentada ao vivo, em 3D.</h2>
            <p>Casa Views e Indemetal dividem a mesma apresentação, aberta direto no navegador.</p>
            <Elo para="/innovation-week/casa-views" className="nv-link">Abrir a apresentação</Elo>
          </div>
        </div>
      </section>

      <Servicos
        titulo="O que a Studios faz."
        itens={[
          { nome: 'Maquete eletrônica 3D', texto: 'Para vender ou aprovar o projeto antes da obra.', rota: '/studios/maquete-eletronica-3d' },
          { nome: 'Mockup de produto', texto: 'O produto na mesa antes de a fábrica produzir.', rota: '/studios/mockup-3d-de-produto' },
          { nome: 'Animação 3D', texto: 'Para mostrar por dentro o que a câmera não alcança.', rota: '/studios/animacao-3d' },
          { nome: 'Identidade visual', texto: 'Logo, cores e regras para a marca ser reconhecida.', rota: '/studios/identidade-visual-e-branding' },
        ]}
      />
      <Final rota="/studios" divisao="studios" titulo="O que você quer ver pronto?" />
    </>
  );
}

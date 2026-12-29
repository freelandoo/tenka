import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { gestaoV2 } from '../../../features/panel/gestao';
import { Bell, Users, RefreshCw, ArrowRight, CalendarCheck, ClipboardList, MessageSquare } from 'lucide-react';
import { fetchStatus, type WhatsappStatus } from '../../../features/whatsapp/whatsappService';
import {
  fetchGoogleStatus,
  type GoogleStatus,
} from '../../../features/whatsapp/meetingsService';

type Estado = 'ok' | 'pendente' | 'off' | 'falha' | 'carregando' | 'conectando';

const ESTADO_LABEL: Record<Estado, string> = {
  ok: 'Conectado',
  carregando: 'Consultando…',
  falha: 'Consulta indisponível',
  conectando: 'Conectando…',
  pendente: 'Configurado, sem conexão',
  off: 'Não configurado',
};

function StatusPill({ estado }: { estado: Estado }) {
  return <span className={`panel-pill panel-pill--${estado}`}>{ESTADO_LABEL[estado]}</span>;
}

function useIntegration<T>(load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<T | null | undefined>();
  useEffect(() => {
    let active = true;
    load().then(result => { if (active) setData(result); })
      .catch(() => { if (active) setData(null); });
    return () => { active = false; };
  }, [load, attempt]);
  return { data, retry: () => { setData(undefined); setAttempt(n => n + 1); } };
}

function connection(data: WhatsappStatus | GoogleStatus | null | undefined): Estado {
  if (data === undefined) return 'carregando';
  if (data === null) return 'falha';
  if (!data.configured) return 'off';
  if ('connected' in data) return data.connected ? 'ok' : 'pendente';
  if (data.instance?.status === 'connecting') return 'conectando';
  return data.instance?.status === 'connected' ? 'ok' : 'pendente';
}

export default function AdminSettingsPage() {
  const { data: whatsapp, retry: retryWhatsapp } = useIntegration(fetchStatus);
  const { data: google, retry: retryGoogle } = useIntegration(fetchGoogleStatus);
  const estadoWhatsapp = connection(whatsapp);
  const estadoGoogle = connection(google);

  if (gestaoV2) return (
    <div className="settings-home">
      <header className="settings-heading">
        <div><p className="panel-eyebrow">Administração</p><h1>Configurações</h1></div>
        <Link className="panel-btn" to="/painel/configuracoes">Meu perfil <ArrowRight size={16} /></Link>
      </header>
      <section aria-labelledby="integrations">
        <h2 id="integrations">Integrações</h2>
        <div className="settings-list">
          {[
            { name: 'WhatsApp', Icon: MessageSquare, state: estadoWhatsapp, retry: retryWhatsapp,
              hint: 'Conexão do número da agência e grupo interno.', action: 'Abrir atendimento' },
            { name: 'Google Agenda', Icon: CalendarCheck, state: estadoGoogle, retry: retryGoogle,
              hint: google?.connected && google.email ? google.email : 'Autorize a agenda ao marcar uma reunião no Atendimento.',
              action: 'Ir para atendimento' },
          ].map(({ name, Icon, state, hint, retry, action }) =>
            <article key={name} className="settings-row">
              <span className="settings-icon"><Icon size={20} aria-hidden /></span>
              <div><h3>{name}</h3><p>{hint}</p></div>
              <div aria-live="polite"><StatusPill estado={state} /></div>
              {state === 'falha'
                ? <button className="panel-btn" onClick={retry} aria-label={`Tentar novamente • ${name}`}><RefreshCw size={15} /> Tentar novamente</button>
                : <Link className="panel-btn" to="/painel/atendimento">{action}<ArrowRight size={15} /></Link>}
            </article>)}
        </div>
      </section>
      <div className="settings-columns">
        <section aria-labelledby="management">
          <h2 id="management">Gestão da empresa</h2>
          <div className="settings-list">
            {[
              { name: 'Usuários', Icon: Users, hint: 'Cadastros e permissões', path: 'admin/usuarios' },
              { name: 'Lembretes da operação', Icon: Bell, hint: 'Avisos da equipe no Atendimento', path: 'atendimento?aba=lembretes' },
              { name: 'Registro de auditoria', Icon: ClipboardList, hint: 'Ações, falhas e histórico de execução', path: 'admin/configuracoes/registro-de-auditoria' },
            ].map(({ name, Icon, hint, path }) =>
              <Link key={path} className="settings-row" to={`/painel/${path}`}>
                <span className="settings-icon"><Icon size={19} aria-hidden /></span>
                <div><h3>{name}</h3><p>{hint}</p></div><ArrowRight size={17} aria-hidden />
              </Link>)}
          </div>
        </section>
        <section aria-labelledby="roles">
          <h2 id="roles">Papéis e acesso</h2>
          <dl className="settings-list">
            <div><dt>Administrador</dt><dd>Gerencia a operação, os acessos e o financeiro.</dd></div>
            <div><dt>Equipe</dt><dd>Acompanha as diárias e os projetos em que participa.</dd></div>
            <div><dt>Cliente</dt><dd>Consulta seus projetos, aprova entregas e acompanha cobranças no portal.</dd></div>
          </dl>
        </section>
      </div>
    </div>
  );

  return (
    <>
      <header style={{ marginBottom: 22 }}>
        <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
          Administração
        </p>
        <h1 style={{ fontSize: 23, fontWeight: 700 }}>Configurações</h1>
        <p
          style={{
            fontSize: 13.5,
            color: 'var(--panel-text-dim)',
            marginTop: 6,
            maxWidth: 640,
            lineHeight: 1.55,
          }}
        >
          Ajustes que valem para a plataforma inteira. Sua conta (nome e senha) fica em{' '}
          <Link to="/painel/configuracoes" className="panel-link">
            Configurações da conta
          </Link>
          .
        </p>
      </header>

      <section>
        <div className="panel-section__head">
          <h2 className="panel-section__title">Integrações</h2>
        </div>
        <div className="panel-cards">
          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">
                <MessageSquare size={16} aria-hidden="true" />
                WhatsApp
              </h3>
              <StatusPill estado={estadoWhatsapp} />
            </div>
            <p className="panel-card__text">
              Inbox de atendimento da agência. A conexão da instância e o grupo interno são
              gerenciados na própria tela de Atendimento.
            </p>
            <Link to="/painel/atendimento" className="panel-btn">
              Abrir Atendimento
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </article>

          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">
                <CalendarCheck size={16} aria-hidden="true" />
                Google Agenda
              </h3>
              <StatusPill estado={estadoGoogle} />
            </div>
            <p className="panel-card__text">
              Reuniões criadas pelo painel entram na agenda autorizada
              {google?.email ? ` (${google.email})` : ''}. A autorização é feita a partir do
              agendamento de uma reunião.
            </p>
          </article>

          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">
                <ClipboardList size={16} aria-hidden="true" />
                Registro de auditoria
              </h3>
            </div>
            <p className="panel-card__text">
              Consulte ações manuais e automáticas, entregas, falhas e objetos criados na plataforma.
            </p>
            <Link to="/painel/admin/configuracoes/registro-de-auditoria" className="panel-btn">
              Abrir registro
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </article>
        </div>
      </section>

      <section style={{ marginTop: 30 }}>
        <div className="panel-section__head">
          <h2 className="panel-section__title">Papéis e acesso</h2>
        </div>
        <div className="panel-cards">
          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">Administrador</h3>
            </div>
            <p className="panel-card__text">
              Acessa esta área, gerencia usuários, clientes, projetos, permissões e o
              financeiro.
            </p>
          </article>
          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">Equipe</h3>
            </div>
            <p className="panel-card__text">
              Vê a operação — board, diárias e carteira — com os projetos em que está
              atribuída. Não entra na Administração.
            </p>
          </article>
          <article className="panel-card">
            <div className="panel-card__head">
              <h3 className="panel-card__title">Cliente</h3>
            </div>
            <p className="panel-card__text">
              Vê apenas a própria conta: seus projetos, serviços contratados e cobranças. Não
              enxerga nada da operação nem de outros clientes.
            </p>
          </article>
        </div>
      </section>
    </>
  );
}

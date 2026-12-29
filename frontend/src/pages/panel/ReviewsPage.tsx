import { useDraftClose } from '../../features/panel/useDraftClose';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Plus, RefreshCw, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiRequest } from '../../lib/api/client';
import { useAdminBoardData } from '../../features/admin/useAdminBoardData';
import { PanelOverlay } from '../../features/panel/PanelOverlay';
import { useToast } from '../../features/panel/ToastContext';
import { formatDateTime } from '../../features/panel/format';

interface Review {
  id: string; project_id: string; version: number; title: string; description: string; link: string;
  decision: 'approved' | 'changes' | null; feedback: string; created_at: string; reviewed_at: string | null;
  project_name: string; client_name?: string; author_name?: string; reviewer_name?: string;
}
const labels = { open: 'Aguardando revisão', approved: 'Aprovada', changes: 'Ajustes pedidos' };

export default function ReviewsPage({ portal = false }: { portal?: boolean }) {
  const [params] = useSearchParams();
  const [reviews, setReviews] = useState<Review[]>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Review>();
  const [publish, setPublish] = useState<string | null>(portal ? null : params.get('projeto'));
  const [filter, setFilter] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    let current = true;
    apiRequest<{ reviews: Review[] }>(portal ? '/me/reviews' : '/admin/reviews').then(data => {
      if (current) { setReviews(data.reviews); setFailed(false); }
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [portal, revision]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  const visible = reviews?.filter(r => !filter || (r.decision ?? 'open') === filter);
  return <div className="work-page">
    <header className="work-top">
      <div><h1>{portal ? 'Revisões' : 'Entregas'}</h1>
        <p>{portal ? 'Confira cada versão e diga se podemos seguir.' : 'Publique no portal e acompanhe o retorno de cada cliente.'}</p>
      </div>
      <button className="panel-btn" aria-label="Atualizar entregas" onClick={refresh}><RefreshCw size={16} /></button>
      {!portal && <button className="panel-btn panel-btn--primary" disabled={!reviews || failed}
        onClick={() => setPublish('')}><Plus size={16} /> Nova entrega</button>}
    </header>
    {failed && <p role="alert">Falha ao atualizar as entregas. <button className="panel-btn" onClick={refresh}>Tentar novamente</button></p>}
    {!failed && !reviews && <p role="status">Consultando entregas…</p>}
    {reviews && <>
      <div className="work-stages" role="group" aria-label="Filtrar entregas">
        {[['','Todas'], ...Object.entries(labels)].map(([key, label]) =>
          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}<b>{reviews.filter(r => !key || (r.decision ?? 'open') === key).length}</b>
          </button>)}
      </div>
      <div className="work-list">
        {!visible?.length && <p>{reviews.length ? 'Nenhuma versão nesta seleção.' : 'As entregas vão aparecer aqui quando forem publicadas.'}</p>}
        {visible?.map(item => <button className="work-row" key={item.id} onClick={() => setSelected(item)}>
          <span><strong>{item.title}</strong><small>{item.project_name}{item.client_name && ' · ' + item.client_name}</small></span>
          <span>Versão {item.version}<small>{formatDateTime(item.created_at)}</small></span>
          <span><b className="work-tag" data-state={item.decision ?? 'open'}>{labels[item.decision ?? 'open']}</b></span>
          <span className="work-next">{portal && !item.decision ? 'Revisar' : 'Ver detalhes'} <ArrowUpRight size={16} /></span>
        </button>)}
      </div>
      {selected && <ReviewDetails item={selected} portal={portal} close={() => setSelected(undefined)}
        updated={() => { setSelected(undefined); refresh(); }}
        next={reviews.find(r => r.project_id === selected.project_id)?.id === selected.id && !!selected.decision
          ? () => { setPublish(selected.project_id); setSelected(undefined); } : undefined} />}
      {!portal && publish !== null && <Publish initial={publish} reviews={reviews} close={() => setPublish(null)}
        updated={() => { setPublish(null); setFilter(''); refresh(); }} />}
    </>}
  </div>;
}

function ReviewDetails({ item, portal, close, updated, next }: {
  item: Review; portal: boolean; close(): void; updated(): void; next?: () => void;
}) {
  const [choice, setChoice] = useState<'approved' | 'changes'>();
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();
  async function save() {
    if (busy || !choice) return;
    setBusy(true);
    try {
      await apiRequest('/me/reviews/' + item.id + '/decision', { method: 'POST', body: { decision: choice, feedback } });
      toast('success', 'Resposta registrada.'); updated();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Falha ao responder.'); }
    finally { setBusy(false); }
  }
  const { requestClose, prompt } = useDraftClose(Boolean(feedback), busy, close);
  return <><PanelOverlay variant="drawer" labelledBy="review-title" onClose={requestClose}>
    <div className="work-form">
      <header className="work-top"><h2 id="review-title">{item.title}</h2>
        <button disabled={busy} aria-label="Fechar" onClick={requestClose}><X /></button></header>
      <p>{item.project_name} · Versão {item.version} · {formatDateTime(item.created_at)}</p>
      {item.author_name && <p>Publicado por {item.author_name} para {item.client_name}</p>}
      <blockquote>{item.description}</blockquote>
      {item.link && <a className="panel-btn" href={item.link} rel="noreferrer" target="_blank">Abrir material <ArrowUpRight size={16} /></a>}
      {item.reviewed_at && <p>{labels[item.decision ?? 'open']} · {formatDateTime(item.reviewed_at)} {item.reviewer_name}</p>}
      {item.feedback && <blockquote>{item.feedback}</blockquote>}
      {portal && !item.decision && <>
        <label>Comentário<textarea className="panel-textarea" value={feedback} maxLength={2000}
          onChange={e => setFeedback(e.target.value)} placeholder="Indique o que deve mudar se precisar de ajustes." /></label>
        <div className="work-top">
          <button className="panel-btn" disabled={busy} aria-pressed={choice === 'changes'} onClick={() => setChoice('changes')}>Pedir ajustes</button>
          <button className="panel-btn" disabled={busy} aria-pressed={choice === 'approved'} onClick={() => setChoice('approved')}>Aprovar versão</button>
        </div>
        {choice && <>
          <p>{choice === 'changes' ? 'Descreva os ajustes no comentário.' : 'A aprovação fica registrada para esta versão.'}</p>
          <button className="panel-btn panel-btn--primary" disabled={busy || (choice === 'changes' && !feedback.trim())}
            onClick={() => void save()}>{choice === 'changes' ? 'Confirmar pedido de ajustes' : 'Confirmar aprovação'}</button>
        </>}
      </>}
      {!portal && next && <button className="panel-btn panel-btn--primary" onClick={next}>Preparar nova versão</button>}
      {error && <p role="alert">{error}</p>}
    </div>
  </PanelOverlay>{prompt}</>;
}

function Publish({ initial, reviews, close, updated }: {
  initial: string; reviews: Review[]; close(): void; updated(): void;
}) {
  const { projects, status, refresh } = useAdminBoardData();
  const [id, setId] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();
  const project = projects.find(p => p.id === id && p.client_id);
  const previous = reviews.find(r => r.project_id === id);
  const blocked = previous && !previous.decision;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project || blocked || busy) return;
    setBusy(true);
    try {
      const fields = new FormData(event.currentTarget);
      await apiRequest('/admin/projects/' + id + '/reviews', { method: 'POST', body: {
        clientId: project.client_id, previousVersion: previous?.version ?? 0,
        title: fields.get('title'), description: fields.get('description'), link: fields.get('link'),
      } });
      toast('success', 'Versão disponível no portal.'); updated();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível publicar.'); }
    finally { setBusy(false); }
  }
  const [dirty, setDirty] = useState(false);
  const { requestClose, prompt } = useDraftClose(dirty, busy, close);
  return <><PanelOverlay variant="drawer" labelledBy="publish-title" onClose={requestClose}>
    <form className="work-form" onChange={() => setDirty(true)} onSubmit={submit}>
      <h2 id="publish-title">Nova entrega</h2>
      {status === 'error' && <button className="panel-btn" type="button" onClick={() => void refresh()}>Recarregar projetos</button>}
      <label>Projeto e cliente<select required className="panel-select" value={id} onChange={e => setId(e.target.value)}>
        <option value="">Escolha o projeto</option>
        {projects.filter(p => p.client_id).map(p => <option key={p.id} value={p.id}>{p.name} · {p.client_name}</option>)}
      </select></label>
      {blocked ? <p>Há uma versão aguardando resposta deste cliente.</p> :
        <fieldset className="work-form" key={id} disabled={!project || busy}>
          {previous?.feedback && <blockquote>{previous.feedback}</blockquote>}
          <label>Título da entrega<input required className="panel-input" maxLength={120} name="title" defaultValue={previous?.title} /></label>
          <label>O que o cliente deve revisar?<textarea required className="panel-textarea" name="description" maxLength={3000} /></label>
          <label>Link do material (opcional)<input className="panel-input" name="link" type="url" pattern="https://.+" placeholder="https://" maxLength={2048} /></label>
          {project && <label className="work-consent"><input type="checkbox" required /> Conferi o material e o acesso de {project.client_name}.</label>}
          <button className="panel-btn panel-btn--primary">Publicar no portal</button>
        </fieldset>}
      {error && <p role="alert">{error}</p>}
      <button className="panel-btn" type="button" disabled={busy} onClick={requestClose}>Cancelar</button>
    </form>
  </PanelOverlay>{prompt}</>;
}

import { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/api/client';
import { fetchGroups, type GroupSummary } from '../whatsapp/whatsappService';
import { gestaoV2 } from '../panel/gestao';
import { PanelOverlay } from '../panel/PanelOverlay';
import { useDraftClose } from '../panel/useDraftClose';
import { ReminderMessagePreview } from './ReminderMessagePreview';

type Section = 'agenda' | 'receivables' | 'receipts' | 'costs' | 'store' | 'sales' | 'followup' | 'billing_links'
  | 'projects' | 'leads' | 'recurring' | 'weekly_growth' | 'projects_list' | 'agenda_list';
interface ReminderForm {
  name: string;
  cadence: 'daily' | 'weekly';
  weekdays: number[];
  localTime: string;
  timeZone: string;
  sectionKeys: Section[];
  targetGroupJid: string | null;
}
interface Reminder extends ReminderForm {
  id: string;
  targetGroupName: string | null;
  enabled: boolean;
}
interface Delivery {
  id: string;
  reminderName: string;
  kind: 'scheduled' | 'test';
  date: string;
  time: string;
  timeZone: string;
  groupName: string;
  status: 'preparing' | 'sent' | 'failed' | 'uncertain';
  text: string | null;
  errorCode: string | null;
}

const days = [
  [1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [7, 'Dom'],
] as const;
// Ordem e frequências espelham backend/src/reminders/contracts.ts (sectionCadences).
const sectionLabels: Record<Section, string> = {
  billing_links: 'Cobranças de clientes', projects: 'Projetos', agenda: 'Diárias (por pessoa)',
  followup: 'Acompanhamento de clientes', receivables: 'A receber', recurring: 'Recorrência atual',
  receipts: 'Pagamentos recebidos', costs: 'Custos', store: 'Vitrine', sales: 'Vendas', leads: 'Leads e clientes',
  weekly_growth: 'Crescimento semanal (comparação)',
  projects_list: 'Lista de projetos em aberto (com nome)', agenda_list: 'Lista de diárias por pessoa (com título)',
};
const weeklyOnly: Section[] = ['weekly_growth'];
const dailyOnly: Section[] = ['followup', 'receivables', 'receipts', 'costs', 'store', 'projects_list', 'agenda_list'];
const fitsCadence = (section: Section, cadence: ReminderForm['cadence']) =>
  cadence === 'weekly' ? !dailyOnly.includes(section) : !weeklyOnly.includes(section);
// Diário curto (~6 linhas): só o que pede ação hoje. O resto vai no semanal.
const dailySections: Section[] = ['billing_links', 'agenda', 'projects', 'receivables', 'recurring'];
const weeklySections: Section[] = ['weekly_growth', 'billing_links', 'projects', 'agenda', 'recurring', 'sales'];
const blank = (): ReminderForm => ({
  name: 'Resumo da manhã', cadence: 'daily', weekdays: [1, 2, 3, 4, 5],
  localTime: '08:00', timeZone: 'America/Sao_Paulo',
  sectionKeys: [...dailySections], targetGroupJid: null,
});
const fieldStyle = { display: 'grid', gap: 6 } as const;
const groupFieldStyle = { display: 'grid', gap: 6, flex: '1 1 180px', minWidth: 160 } as const;
function saveError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'grupo-indisponivel') {
    return 'O grupo não está disponível no número conectado. Atualize a lista de grupos.';
  }
  if (err instanceof ApiError && err.code === 'invalid-body') return 'Confira nome, dias, horário, fuso e informações selecionadas.';
  return 'Não foi possível salvar o lembrete. Tente novamente.';
}
function actionError(err: unknown): string {
  const code = err instanceof ApiError ? err.code : '';
  if (code === 'grupo-indisponivel' || code === 'group-from-other-instance') {
    return 'O grupo não pertence mais ao número conectado. Escolha outro grupo e salve novamente.';
  }
  if (code === 'group-required') return 'Escolha um grupo de destino antes de ativar.';
  if (code === 'invalid-configuration') return 'Revise as informações e salve o lembrete novamente.';
  if (code === 'reminder-changed') return 'O lembrete mudou. Atualize a lista e tente novamente.';
  if (code === 'whatsapp-unavailable') return 'Conecte o WhatsApp e tente novamente.';
  return 'Não foi possível atualizar o lembrete. Tente novamente.';
}

export function RemindersManager() {
  const [items, setItems] = useState<Reminder[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [form, setForm] = useState<ReminderForm>(blank);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  /** Painel novo: o formulário mora numa gaveta e a tela mostra primeiro o que já existe. */
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [groupError, setGroupError] = useState('');
  const [history, setHistory] = useState<Delivery[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(true);
  const [actionFailure, setActionFailure] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const load = async () => {
    try {
      const result = await apiRequest<{ reminders: Reminder[] }>('/internal-reminders');
      setItems(result.reminders);
      setError('');
    } catch {
      setError('Não foi possível carregar os lembretes.');
    } finally {
      setLoading(false);
    }
  };
  const loadGroups = async () => {
    try { setGroups(await fetchGroups()); setGroupError(''); }
    catch { setGroupError('Conecte o WhatsApp para carregar os grupos.'); }
  };
  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const result = await apiRequest<{ deliveries: Delivery[] }>('/internal-reminders/history');
      setHistory(result.deliveries);
      setHistoryError('');
    } catch { setHistoryError('Não foi possível carregar o histórico.'); }
    finally { setHistoryLoading(false); }
  };
  useEffect(() => { void load(); void loadGroups(); void loadHistory(); }, []);

  const update = <K extends keyof ReminderForm>(key: K, value: ReminderForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setPreview('');
  };
  const reset = () => { setEditingId(null); setForm(blank()); setPreview(''); setError(''); setOpen(false); setDirty(false); };
  const { requestClose, prompt } = useDraftClose(dirty, busy, reset);
  const edit = (item: Reminder) => {
    setEditingId(item.id);
    setForm({ name: item.name, cadence: item.cadence, weekdays: item.weekdays,
      localTime: item.localTime, timeZone: item.timeZone, sectionKeys: item.sectionKeys,
      targetGroupJid: item.targetGroupJid });
    setPreview(''); setError(''); setOpen(true);
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      await apiRequest(editingId ? `/internal-reminders/${editingId}` : '/internal-reminders', {
        method: editingId ? 'PUT' : 'POST', body: form,
      });
      await load();
      reset();
    } catch (err) {
      setError(saveError(err));
    } finally { setBusy(false); }
  };
  const action = async (id: string, kind: 'pause' | 'duplicate' | 'activate') => {
    setBusy(true); setActionFailure(''); setActionSuccess('');
    try {
      await apiRequest(`/internal-reminders/${id}/${kind}`, { method: 'POST' });
      await load();
    } catch (err) {
      setActionFailure(actionError(err));
    } finally { setBusy(false); }
  };
  const sendTest = async (id: string) => {
    setBusy(true); setActionFailure(''); setActionSuccess('');
    try {
      await apiRequest(`/internal-reminders/${id}/test`, { method: 'POST' });
      setActionSuccess('Teste enviado ao grupo com os dados reais.');
    } catch (err) {
      setActionFailure(err instanceof ApiError && err.code === 'test-too-soon'
        ? 'Aguarde um minuto antes de enviar outro teste deste lembrete.'
        : 'O teste não foi confirmado. Confira o histórico de envios.');
    } finally {
      await loadHistory();
      setBusy(false);
    }
  };
  const showPreview = async () => {
    setBusy(true); setError('');
    try {
      const result = await apiRequest<{ text: string }>('/internal-reminders/preview', {
        method: 'POST', body: { timeZone: form.timeZone, sectionKeys: form.sectionKeys, cadence: form.cadence,
          targetGroupJid: form.targetGroupJid, reminderId: editingId },
      });
      setPreview(result.text);
    } catch { setError('Não foi possível montar a prévia.'); }
    finally { setBusy(false); }
  };

  const fields = (
    <div style={{ marginTop: gestaoV2 ? 0 : 18, display: 'grid', gap: 14 }} onChange={() => setDirty(true)}>
      {gestaoV2 ? <h2 id="reminder-form-title">{editingId ? 'Editar lembrete' : 'Novo lembrete'}</h2>
        : <h3 className="panel-card__title">{editingId ? 'Editar lembrete' : 'Novo lembrete'}</h3>}
      {!editingId && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" style={{ justifySelf: 'start' }}
        onClick={() => { setDirty(true); setForm({ ...blank(), name: 'Resumo de vendas', localTime: '17:00', sectionKeys: ['sales'] }); setPreview(''); }}>
        Usar modelo de vendas · 17h
      </button>}
      <label style={fieldStyle}>Nome<input className="panel-input" value={form.name} maxLength={120} onChange={(e) => update('name', e.target.value)} /></label>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <label style={groupFieldStyle}>Frequência<select className="panel-input" value={form.cadence} onChange={(e) => {
          const cadence = e.target.value as ReminderForm['cadence'];
          setForm((current) => ({ ...current, cadence,
            weekdays: cadence === 'weekly' ? [1] : [1, 2, 3, 4, 5],
            sectionKeys: cadence === 'weekly' ? [...weeklySections] : [...dailySections] }));
          setPreview('');
        }}><option value="daily">Diário</option><option value="weekly">Semanal</option></select></label>
        <label style={groupFieldStyle}>Horário<input className="panel-input" type="time" value={form.localTime} onChange={(e) => update('localTime', e.target.value)} /></label>
        <label style={groupFieldStyle}>Fuso horário<input className="panel-input" value={form.timeZone} placeholder="America/Sao_Paulo" onChange={(e) => update('timeZone', e.target.value)} /></label>
      </div>
      <fieldset style={{ border: 0, padding: 0 }}><legend>Dias de envio</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
          {days.map(([number, label]) => <label key={number} className="panel-checkbox">
            <input type={form.cadence === 'weekly' ? 'radio' : 'checkbox'} name="reminder-days"
              checked={form.weekdays.includes(number)} onChange={() => update('weekdays', form.cadence === 'weekly'
                ? [number] : form.weekdays.includes(number) ? form.weekdays.filter((day) => day !== number) : [...form.weekdays, number].sort())} />{label}
          </label>)}
        </div>
      </fieldset>
      <fieldset style={{ border: 0, padding: 0 }}><legend>Informações na mensagem</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
          {(Object.keys(sectionLabels) as Section[]).filter((section) => fitsCadence(section, form.cadence))
            .map((section) => <label key={section} className="panel-checkbox"><input type="checkbox"
              checked={form.sectionKeys.includes(section)} onChange={() => update('sectionKeys', form.sectionKeys.includes(section)
                ? form.sectionKeys.filter((key) => key !== section) : [...form.sectionKeys, section])} />{sectionLabels[section]}</label>)}
        </div>
      </fieldset>
      <label style={fieldStyle}>Grupo de destino<select className="panel-input" value={form.targetGroupJid ?? ''} onChange={(e) => update('targetGroupJid', e.target.value || null)}>
        <option value="">Escolher depois</option>
        {form.targetGroupJid && !groups.some((group) => group.jid === form.targetGroupJid) &&
          <option value={form.targetGroupJid}>{items.find((item) => item.id === editingId)?.targetGroupName || 'Grupo salvo'}</option>}
        {groups.map((group) => <option key={group.jid} value={group.jid}>{group.subject}</option>)}
      </select></label>
      {groupError && <p className="panel-card__note">{groupError} <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={() => void loadGroups()}>Atualizar grupos</button></p>}
      {form.cadence === 'weekly' && <p className="panel-card__note">O resumo vale para a última semana encerrada, de segunda a domingo; o crescimento compara com a semana anterior.</p>}
      {editingId && items.find((item) => item.id === editingId)?.enabled &&
        <p className="panel-card__note">Salvar alterações pausa este lembrete. Revise e ative novamente.</p>}
      {error && <p role="alert" style={{ color: 'var(--panel-danger)' }}>{error}</p>}
      {preview && <ReminderMessagePreview message={preview} />}
      <div className="draft-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className={`panel-btn panel-btn--sm${gestaoV2 ? ' panel-btn--primary' : ''}`} disabled={busy || !form.name.trim() || !form.weekdays.length || !form.sectionKeys.length} onClick={() => void save()}>{busy ? 'Aguarde…' : 'Salvar rascunho'}</button>
        <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy || !form.sectionKeys.length} onClick={() => void showPreview()}>Ver prévia</button>
        {(editingId || gestaoV2) && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={requestClose}>{editingId ? 'Cancelar edição' : 'Cancelar'}</button>}
      </div>
    </div>
  );

  return (<>
    {open && <PanelOverlay variant="drawer" closeButton labelledBy="reminder-form-title" onClose={requestClose}>{fields}</PanelOverlay>}
    {prompt}
    <section className="panel-card" style={{ marginBottom: 20 }} aria-label="Lembretes internos">
      <div className="panel-card__head">
        <h2 className="panel-card__title">{gestaoV2 ? 'Lembretes salvos' : 'Lembretes internos'}</h2>
        {gestaoV2 && <button type="button" className="panel-btn panel-btn--primary" onClick={() => { reset(); setOpen(true); }}>Novo lembrete</button>}
        {!gestaoV2 && editingId && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={reset}>Novo lembrete</button>}
      </div>
      <p className="panel-card__text">{gestaoV2 ? 'Só os lembretes ativos são enviados, nos dias e no horário escolhidos.'
        : 'Configure as mensagens e salve o rascunho. Depois, ative o lembrete para enviar nos dias e no horário escolhidos.'}</p>
      {!gestaoV2 && fields}

      <div style={gestaoV2 ? undefined : { borderTop: '1px solid var(--panel-line)', marginTop: 22, paddingTop: 18 }}>
        {!gestaoV2 && <h3 className="panel-card__title">Lembretes salvos</h3>}
        {gestaoV2 && !open && error && <p role="alert" style={{ color: 'var(--panel-danger)', marginTop: 8 }}>{error}{' '}
          <button type="button" className="panel-btn panel-btn--sm" onClick={() => void load()}>Tentar novamente</button></p>}
        {actionFailure && <p role="alert" style={{ color: 'var(--panel-danger)', marginTop: 8 }}>{actionFailure}</p>}
        {actionSuccess && <p role="status" className="panel-card__note" style={{ marginTop: 8 }}>{actionSuccess}</p>}
        {loading ? <p style={{ marginTop: 12 }}>Carregando lembretes…</p> : items.length ? (
          <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            {items.map((item) => (
              <div key={item.id} style={{ border: '1px solid var(--panel-line)', borderRadius: 10, padding: 12 }}>
                <strong>{item.name}</strong>
                <p className="panel-card__text">{item.cadence === 'daily' ? 'Diário' : 'Semanal'} · {item.localTime} · {item.targetGroupName || 'Sem grupo'} · {item.enabled ? 'Ativo' : 'Rascunho'}</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  <button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => edit(item)}>Editar</button>
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={() => void action(item.id, 'duplicate')}>Duplicar</button>
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
                    disabled={busy || !item.targetGroupJid}
                    title="Envia agora ao grupo um teste com os dados reais deste lembrete"
                    aria-label={`Enviar teste do lembrete ${item.name}`}
                    style={{ fontSize: 12, padding: '5px 9px' }}
                    onClick={() => void sendTest(item.id)}>Enviar teste</button>
                  {item.enabled && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={() => void action(item.id, 'pause')}>Pausar</button>}
                  {!item.enabled &&
                    <button type="button" className="panel-btn panel-btn--sm"
                      disabled={busy || !item.targetGroupJid}
                      onClick={() => void action(item.id, 'activate')}>Ativar</button>}
                </div>
                {!item.targetGroupJid &&
                  <p className="panel-card__note">Escolha um grupo de destino para ativar ou enviar um teste.</p>}
              </div>
            ))}
          </div>
        ) : !error && <p className="panel-card__text" style={{ marginTop: 12 }}>Nenhum lembrete configurado.</p>}
      </div>
    </section>
    <section className="panel-card" aria-label="Histórico de lembretes">
      <div className="panel-card__head">
        <h2 className="panel-card__title">Histórico de envios</h2>
        <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
          onClick={() => void loadHistory()}>Atualizar</button>
      </div>
      {historyLoading && <p className="panel-card__text" style={{ marginTop: 12 }}>Carregando histórico…</p>}
      {historyError && <p role="alert" className="panel-card__text">{historyError}</p>}
      {!historyLoading && !historyError && history.length === 0 &&
        <p className="panel-card__text" style={{ marginTop: 12 }}>Nenhum envio registrado ainda.</p>}
      {history.length > 0 && <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
        {history.map((delivery) => <article key={delivery.id}
          style={{ border: '1px solid var(--panel-line)', borderRadius: 10, padding: 12 }}>
          <strong>{delivery.reminderName}</strong>
          <p className="panel-card__text">
            {delivery.kind === 'test' ? 'Teste manual' : 'Agendado'} · {delivery.date.split('-').reverse().join('/')} · {delivery.time} · {delivery.groupName || 'Grupo sem nome'} ·
            {' '}{delivery.status === 'sent' ? 'Enviado' : delivery.status === 'failed' ? 'Falhou' :
              delivery.status === 'uncertain' ? 'Envio não confirmado' : 'Preparando'}
          </p>
          {delivery.status === 'uncertain' &&
            <p className="panel-card__note">Não será reenviado automaticamente para evitar duplicidade.</p>}
          {delivery.status === 'failed' &&
            <p className="panel-card__note">{delivery.errorCode === 'horario-perdido'
              ? 'O horário passou há mais de uma hora. A mensagem não foi enviada com atraso.'
              : 'Confira a conexão, o grupo e os dados antes do próximo horário.'}</p>}
          {delivery.text && <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: 'pointer' }}>Ver mensagem</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit', lineHeight: 1.6, marginTop: 8 }}>{delivery.text}</pre>
          </details>}
        </article>)}
      </div>}
    </section>
  </>);
}

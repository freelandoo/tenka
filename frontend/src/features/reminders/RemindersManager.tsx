import { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/api/client';
import { fetchGroups, type GroupSummary } from '../whatsapp/whatsappService';

type Section = 'agenda' | 'receivables' | 'receipts' | 'costs' | 'store' | 'weekly_growth';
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

const days = [
  [1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [7, 'Dom'],
] as const;
const sectionLabels: Record<Section, string> = {
  agenda: 'Agenda e pendências', receivables: 'A receber', receipts: 'Pagamentos recebidos',
  costs: 'Custos', store: 'Vitrine', weekly_growth: 'Crescimento semanal',
};
const dailySections: Section[] = ['agenda', 'receivables', 'receipts', 'costs', 'store'];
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

export function RemindersManager() {
  const [items, setItems] = useState<Reminder[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [form, setForm] = useState<ReminderForm>(blank);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [groupError, setGroupError] = useState('');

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
  useEffect(() => { void load(); void loadGroups(); }, []);

  const update = <K extends keyof ReminderForm>(key: K, value: ReminderForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setPreview('');
  };
  const reset = () => { setEditingId(null); setForm(blank()); setPreview(''); setError(''); };
  const edit = (item: Reminder) => {
    setEditingId(item.id);
    setForm({ name: item.name, cadence: item.cadence, weekdays: item.weekdays,
      localTime: item.localTime, timeZone: item.timeZone, sectionKeys: item.sectionKeys,
      targetGroupJid: item.targetGroupJid });
    setPreview('');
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
  const action = async (id: string, kind: 'pause' | 'duplicate') => {
    setBusy(true); setError('');
    try {
      await apiRequest(`/internal-reminders/${id}/${kind}`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar.');
    } finally { setBusy(false); }
  };
  const showPreview = async () => {
    setBusy(true); setError('');
    try {
      const result = await apiRequest<{ text: string }>('/internal-reminders/preview', {
        method: 'POST', body: { timeZone: form.timeZone, sectionKeys: form.sectionKeys },
      });
      setPreview(result.text);
    } catch { setError('Não foi possível montar a prévia.'); }
    finally { setBusy(false); }
  };

  return (
    <section className="panel-card" style={{ marginBottom: 20 }} aria-label="Lembretes internos">
      <div className="panel-card__head">
        <h2 className="panel-card__title">Lembretes internos</h2>
        {editingId && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={reset}>Novo lembrete</button>}
      </div>
      <p className="panel-card__text">Prepare resumos para um grupo da equipe. O envio agendado será ativado na próxima etapa.</p>
      <div style={{ marginTop: 18, display: 'grid', gap: 14 }}>
        <h3 className="panel-card__title">{editingId ? 'Editar lembrete' : 'Novo lembrete'}</h3>
        <label style={fieldStyle}>Nome<input className="panel-input" value={form.name} maxLength={120} onChange={(e) => update('name', e.target.value)} /></label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label style={groupFieldStyle}>Frequência<select className="panel-input" value={form.cadence} onChange={(e) => {
            const cadence = e.target.value as ReminderForm['cadence'];
            setForm((current) => ({ ...current, cadence,
              weekdays: cadence === 'weekly' ? [1] : [1, 2, 3, 4, 5],
              sectionKeys: cadence === 'weekly' ? ['weekly_growth'] : [...dailySections] }));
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
            {(Object.keys(sectionLabels) as Section[]).filter((section) => form.cadence === 'weekly' ? section === 'weekly_growth' : section !== 'weekly_growth')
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
        {form.cadence === 'weekly' && <p className="panel-card__note">A comparação semanal e sua prévia chegam na etapa 5.</p>}
        {error && <p role="alert" style={{ color: '#ff8a87' }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="panel-btn panel-btn--sm" disabled={busy || !form.name.trim() || !form.weekdays.length || !form.sectionKeys.length} onClick={() => void save()}>{busy ? 'Aguarde…' : 'Salvar rascunho'}</button>
          <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy || form.cadence === 'weekly' || !form.sectionKeys.length} onClick={() => void showPreview()}>Ver prévia</button>
          {editingId && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={reset}>Cancelar edição</button>}
        </div>
        {preview && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit', lineHeight: 1.6 }}>{preview}</pre>}
      </div>

      <div style={{ borderTop: '1px solid var(--panel-line)', marginTop: 22, paddingTop: 18 }}>
        <h3 className="panel-card__title">Lembretes salvos</h3>
        {loading ? <p style={{ marginTop: 12 }}>Carregando lembretes…</p> : items.length ? (
          <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            {items.map((item) => (
              <div key={item.id} style={{ border: '1px solid var(--panel-line)', borderRadius: 10, padding: 12 }}>
                <strong>{item.name}</strong>
                <p className="panel-card__text">{item.cadence === 'daily' ? 'Diário' : 'Semanal'} · {item.localTime} · {item.targetGroupName || 'Sem grupo'} · {item.enabled ? 'Ativo' : 'Rascunho'}</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  <button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => edit(item)}>Editar</button>
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={() => void action(item.id, 'duplicate')}>Duplicar</button>
                  {item.enabled && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={() => void action(item.id, 'pause')}>Pausar</button>}
                </div>
              </div>
            ))}
          </div>
        ) : <p className="panel-card__text" style={{ marginTop: 12 }}>Nenhum lembrete configurado.</p>}
      </div>
    </section>
  );
}

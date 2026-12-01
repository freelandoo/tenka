import { useEffect, useState } from 'react';
import { useToast } from '../panel/ToastContext';
import {
  confirmPersonalReportCode, fetchPersonalReportSettings, requestPersonalReportCode,
  savePersonalReportSettings, sendPersonalReportTest, type PersonalReportSettings as Settings,
} from './personalReportsService';

const empty: Settings = {
  phone: '', verified: false, enabled: false, localTimes: ['08:00'], timeZone: 'America/Sao_Paulo',
};

export function PersonalReportSettings() {
  const { toast } = useToast();
  const [saved, setSaved] = useState<Settings>(empty);
  const [phone, setPhone] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [times, setTimes] = useState(['08:00']);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);

  useEffect(() => {
    let active = true;
    fetchPersonalReportSettings().then((settings) => {
      if (!active) return;
      setSaved(settings);
      setPhone(settings.phone);
      setEnabled(settings.enabled);
      setTimes(settings.localTimes);
    }).catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [toast]);

  const phoneChanged = phone.replace(/\D/g, '') !== saved.phone.replace(/\D/g, '');
  const canReceive = saved.verified && !phoneChanged;

  async function save() {
    if (!times.every((time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      || new Set(times).size !== times.length) {
      toast('error', 'Escolha horários válidos e diferentes.');
      return;
    }
    setBusy(true);
    try {
      const next = await savePersonalReportSettings({ phone, enabled: canReceive && enabled, localTimes: times });
      setSaved(next);
      setPhone(next.phone);
      setEnabled(next.enabled);
      setTimes(next.localTimes);
      setCodeRequested(false);
      setCode('');
      toast('success', next.verified ? 'Lembretes atualizados.' : 'Número salvo. Confirme o WhatsApp para ativar os envios.');
    } catch {
      toast('error', 'Não foi possível salvar. Confira o número e tente novamente.');
    } finally { setBusy(false); }
  }

  async function requestCode() {
    setBusy(true);
    try {
      await requestPersonalReportCode();
      setCodeRequested(true);
      toast('success', 'Enviamos um código para o WhatsApp cadastrado.');
    } catch {
      setCodeRequested(true);
      toast('error', 'Não foi possível enviar o código agora. Aguarde um minuto e tente novamente.');
    } finally { setBusy(false); }
  }

  async function confirmCode() {
    setBusy(true);
    try {
      await confirmPersonalReportCode(code);
      setSaved((current) => ({ ...current, verified: true }));
      setCodeRequested(false);
      setCode('');
      toast('success', 'Número confirmado. Agora você pode ativar seus lembretes.');
    } catch {
      toast('error', 'Código inválido ou expirado. Confira a mensagem recebida.');
    } finally { setBusy(false); }
  }

  async function test() {
    setBusy(true);
    try {
      await sendPersonalReportTest();
      toast('success', 'Resumo de teste enviado ao seu WhatsApp.');
    } catch {
      toast('error', 'Não foi possível enviar o teste agora.');
    } finally { setBusy(false); }
  }

  if (loading) return <p className="panel-card__note">Carregando lembretes…</p>;
  if (loadError) return <section className="panel-field" role="alert">
    <p>Não foi possível carregar seus lembretes.</p>
    <button type="button" className="panel-btn panel-btn--sm" style={{ alignSelf: 'start' }}
      onClick={() => window.location.reload()}>Recarregar página</button>
  </section>;

  return (
    <section aria-labelledby="personal-report-title" style={{ border: '1px solid var(--panel-line)', borderRadius: 16, background: 'var(--panel-surface)', padding: 24 }}>
      <h2 id="personal-report-title" style={{ fontSize: 16, fontWeight: 700 }}>Resumo pessoal por WhatsApp</h2>
      <p className="panel-card__note" style={{ margin: '8px 0 20px' }}>
        Receba somente suas tarefas atribuídas, planejamento atrasado, prazos e novas atribuições. Horário de Brasília.
      </p>

      <div className="panel-field" style={{ marginBottom: 18 }}>
        <label htmlFor="personal-report-phone">Seu número de WhatsApp</label>
        <input id="personal-report-phone" type="tel" autoComplete="tel" className="panel-input"
          placeholder="+55 11 99999-9999" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={busy} />
        <small className="panel-field__hint">Salve o número e confirme o código recebido antes de ativar os envios.</small>
      </div>

      {!saved.verified && saved.phone && !phoneChanged && (
        <div style={{ display: 'grid', gap: 10, marginBottom: 22 }}>
          <button type="button" className="panel-btn panel-btn--sm panel-btn--ghost" style={{ justifySelf: 'start' }}
            onClick={() => void requestCode()} disabled={busy}>Enviar código de confirmação</button>
          {codeRequested && (
            <div className="panel-field">
              <label htmlFor="personal-report-code">Código de 6 dígitos</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <input id="personal-report-code" className="panel-input" inputMode="numeric" autoComplete="one-time-code"
                  maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                  style={{ maxWidth: 150 }} disabled={busy} />
                <button type="button" className="panel-btn panel-btn--sm" onClick={() => void confirmCode()}
                  disabled={busy || code.length !== 6}>Confirmar número</button>
              </div>
            </div>
          )}
        </div>
      )}
      {canReceive && <p className="panel-card__note" style={{ marginBottom: 18 }}>Número confirmado.</p>}

      <div className="panel-field" style={{ marginBottom: 20 }}>
        <label>Horários do resumo</label>
        {times.map((time, index) => (
          <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="time" className="panel-input" aria-label={`Horário ${index + 1}`}
              value={time} onChange={(event) => setTimes((current) => current.map((item, i) => i === index ? event.target.value : item))}
              style={{ maxWidth: 160 }} disabled={busy} />
            {times.length > 1 && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
              onClick={() => setTimes((current) => current.filter((_, i) => i !== index))} disabled={busy}
              aria-label={`Remover horário ${index + 1}`}>Remover</button>}
          </div>
        ))}
        {times.length < 3 && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
          style={{ alignSelf: 'start' }} onClick={() => setTimes((current) => [...current, '17:00'])} disabled={busy}>
          + Adicionar horário
        </button>}
        <small className="panel-field__hint">Até três horários por dia. Cada horário envia o resumo atualizado daquele momento.</small>
      </div>

      <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)}
          disabled={busy || !canReceive} />
        Receber meu resumo pessoal todos os dias
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="panel-btn panel-btn--primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Aguarde…' : 'Salvar lembretes'}
        </button>
        <button type="button" className="panel-btn panel-btn--ghost" onClick={() => void test()}
          disabled={busy || !canReceive}>Enviar resumo de teste</button>
      </div>
    </section>
  );
}

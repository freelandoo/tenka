import { useCallback, useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { CHANNELS, originLabel } from '../../config/waOrigin';
import { subscribeRealtime } from '../../lib/api/events';
import { formatCurrencyFromCents, parseCurrencyToCents } from '../panel/format';
import { useToast } from '../panel/ToastContext';
import { LEAD_STATUS, fetchSiteLeads, updateSiteLead, type LeadStatus, type SiteLead } from './siteLeadsService';
import './site-leads.css';

const DATE = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Contatos que chegaram pelo site: de qual página vieram e em que etapa estão. */
export function SiteLeads() {
  const { toast } = useToast();
  const [data, setData] = useState<{ leads: SiteLead[]; unidentified: number } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchSiteLeads());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribeRealtime(['wa_conversations'], () => void load()), [load]);

  const save = async (id: string, body: Parameters<typeof updateSiteLead>[1]) => {
    try {
      await updateSiteLead(id, body);
      await load();
    } catch {
      toast('error', 'Não foi possível salvar o contato.');
    }
  };

  return (
    <section className="site-leads" aria-labelledby="site-leads-title">
      <div className="cart-panel__head">
        <MessageCircle size={17} aria-hidden="true" />
        <h2 id="site-leads-title" className="cart-panel__title">Contatos do site</h2>
        <span className="history__count">{data?.leads.length ?? 0}</span>
      </div>

      {failed && (
        <p className="history__empty" role="alert">
          Falha ao carregar os contatos do site.{' '}
          <button type="button" className="panel-btn panel-btn--sm" onClick={() => void load()}>Tentar de novo</button>
        </p>
      )}
      {!data && !failed && <p className="history__empty">Carregando contatos…</p>}
      {data && (
        <p className="site-leads__note">
          Nos últimos 30 dias, <strong>{data.unidentified}</strong>{' '}
          {data.unidentified === 1 ? 'pessoa escreveu' : 'pessoas escreveram'} no WhatsApp sem código de página
          (origem não identificada).
        </p>
      )}
      {data && data.leads.length === 0 && (
        <p className="history__empty">Nenhum contato ainda. Quem chamar pelo botão de WhatsApp ou pelos formulários do site aparece aqui.</p>
      )}

      <ul className="site-leads__list">
        {data?.leads.map((lead) => <LeadRow key={`${lead.id}:${lead.status}`} lead={lead} onSave={save} />)}
      </ul>
    </section>
  );
}

function LeadRow({ lead, onSave }: { lead: SiteLead; onSave: (id: string, body: Parameters<typeof updateSiteLead>[1]) => Promise<void> }) {
  const [detail, setDetail] = useState(
    lead.status === 'venda' && lead.value_cents != null ? formatCurrencyFromCents(lead.value_cents) : lead.loss_reason,
  );
  const page = lead.origin_code ? originLabel(lead.origin_code) : lead.page_path || 'Formulário do site';
  const contact = [lead.phone, lead.email].filter(Boolean).join(' · ');

  const saveDetail = () => {
    if (lead.status === 'perdido') {
      if (detail.trim() !== lead.loss_reason) void onSave(lead.id, { status: 'perdido', lossReason: detail.trim() });
      return;
    }
    const valueCents = parseCurrencyToCents(detail);
    if (valueCents != null && valueCents !== lead.value_cents) void onSave(lead.id, { status: 'venda', valueCents });
  };

  return (
    <li className="site-leads__row">
      <div className="site-leads__who">
        <strong>{lead.name}</strong>
        <span>{contact || 'Sem telefone visível'}</span>
      </div>
      <div className="site-leads__origin">
        <strong>{page}</strong>
        <span>{[CHANNELS[lead.channel], DATE.format(new Date(lead.created_at))].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="site-leads__stage">
        <select
          className="panel-select"
          disabled={!!lead.converted_project_id}
          aria-label={`Etapa de ${lead.name}`}
          value={lead.status}
          onChange={(e) => void onSave(lead.id, { status: e.target.value as LeadStatus })}
        >
          {Object.entries(LEAD_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {(lead.status === 'venda' || lead.status === 'perdido') && (
          <input
            className="panel-input"
            disabled={!!lead.converted_project_id}
            aria-label={lead.status === 'venda' ? `Valor da venda de ${lead.name}` : `Motivo da perda de ${lead.name}`}
            placeholder={lead.status === 'venda' ? 'Valor, ex.: R$ 650' : 'Motivo da perda'}
            inputMode={lead.status === 'venda' ? 'decimal' : 'text'}
            maxLength={300}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            onBlur={saveDetail}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        )}
      </div>
      {lead.message && (
        <details className="site-leads__message">
          <summary>Ver mensagem</summary>
          <p>{lead.message}</p>
        </details>
      )}
    </li>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { API_BASE_URL } from '../lib/api/client';
import { useNoindex } from '../seo/useSeo';
import { formatCents } from '../store/catalog';
import TabloidHeader from '../tabloid/TabloidHeader';
import '../tabloid/tabloid.css';
import '../pricing/precos.css';
import '../store/store.css';

interface Pix { paymentUrl: string | null; pixPayload: string | null }
interface Installment { number: number; dueDate: string; amountCents: number }

/** Link de cobrança com várias cobranças do cliente (resposta de /finance/client-links/:token). */
interface Split { count: number; firstCents: number; otherCents: number; totalCents: number }

interface ClientLink {
  client: string;
  items: Array<{ description: string; amountCents: number; paid: boolean; project?: string; label?: string;
    kind?: 'stage' | 'monthly' | 'service'; dueDate?: string | null; period?: string | null }>;
  /** Formas de pagamento já calculadas pelo servidor (antes da escolha). */
  options?: { pix: { totalCents: number }; pixInstallments: Split[];
    card: { feeBps: number; feeCents: number; totalCents: number; installments: Split[] } } | null;
  /** O que se repete nos próximos meses e em que dia vence. */
  nextMonths?: { monthly: Array<{ project: string; name: string; amountCents: number }>;
    services: Array<{ name: string; frequency: string; amountCents: number }>;
    dueDay: number | null; dayFixed: boolean; days: number[] } | null;
  totalCents: number;
  status: 'open' | 'paid' | 'revoked';
  method: 'pix' | 'card' | null;
  checkoutState: 'open' | 'creating' | 'ready' | 'uncertain';
  pix: Pix | null;
  checkoutUrl: string | null;
  missing: Array<'email' | 'document'>;
  /** Pix parcelado disponível (só etapas de um mesmo projeto). */
  installments?: { max: number; days: number[] } | null;
  /** Pix parcelado escolhido: as parcelas com vencimento e o Pix de cada uma. */
  schedule?: Array<{ description: string; dueDate: string | null; amountCents: number; paid: boolean;
    pix: Pix | null; pixFrom: string | null }> | null;
  plan?: { installments: number; day: number } | null;
  /** Depois de pago: como seguem a mensalidade e os serviços nos próximos meses. */
  recurring?: {
    monthly: Array<{ subscriptionId: string; description: string; amountCents: number;
      state: 'tracking' | 'link' | 'chosen' | 'managed'; url: string | null }>;
    services: Array<{ serviceId: string; name: string; frequency: string; amountCents: number;
      nextDue: string; pixEachDue: boolean }>;
  } | null;
}

const MESSAGES: Record<string, string> = {
  'cpf-cnpj-obrigatorio': 'Informe seu CPF ou CNPJ para gerar o Pix.',
  'email-obrigatorio': 'Informe seu e-mail para pagar com cartão.',
  'metodo-ja-escolhido': 'A forma de pagamento deste link já foi escolhida.',
  'itens-alterados': 'Uma das cobranças mudou. Fale com a equipe TENKA para receber um link atualizado.',
  'link-indisponivel': 'Este link não está mais disponível.',
  'checkout-incerto-revisao-necessaria': 'Estamos conferindo este pagamento. Fale com a equipe TENKA antes de tentar novamente.',
  'metodo-invalido': 'Confira o e-mail e o CPF/CNPJ informados.',
  'parcelas-invalidas': 'Escolha um número de parcelas dentro do limite.',
  'mensalidade-revisao': 'A equipe TENKA precisa revisar sua mensalidade antes. Fale com a gente.',
  'opcao-indisponivel': 'Esta opção não está disponível para este link.',
  'troca-indisponivel': 'A forma de pagamento não pode mais ser trocada. Fale com a equipe TENKA.',
  'pagamento-em-andamento': 'Já existe um pagamento no cartão em andamento. Aguarde a confirmação ou fale com a equipe TENKA.',
  'troca-tente-novamente': 'Não foi possível conferir o pagamento no cartão agora. Tente de novo em instantes.',
};

/**
 * Barra enquanto o Pix (Asaas) ou o checkout do cartão é gerado. O tempo real
 * não é conhecido: avança rápido no começo e desacelera perto do fim, e some
 * quando o pagamento fica pronto.
 */
function PreparingBar({ label, startedAt }: { label: string; startedAt: number | null }) {
  // Mesmo início do clique em diante: a barra não volta a zero ao trocar de tela.
  const [mounted] = useState(() => Date.now());
  const started = startedAt ?? mounted;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = (now - started) / 1000;
  const percent = Math.min(95, Math.round(100 * (1 - Math.exp(-seconds / 8))));
  return <div role="status" aria-live="polite" style={{ display: 'grid', gap: 8, marginTop: 24 }}>
    <span>{label}</span>
    <div className="pay-progress" role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span style={{ width: `${percent}%` }} />
    </div>
    <small>{seconds > 30 ? 'Está demorando mais que o normal. Esta página atualiza sozinha.'
      : 'Isso leva alguns segundos. Não feche esta página.'}</small>
  </div>;
}

const date = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];
const monthName = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]}/${period.slice(0, 4)}`;
const money = (cents: number) => `R$ ${formatCents(cents)}`;
/** "6x de R$ 118,33" ou "1ª de R$ 118,35 + 5x de R$ 118,33" quando sobra centavo. */
const splitText = (s: Split) => s.count === 1 ? `1x de ${money(s.totalCents)}`
  : s.firstCents === s.otherCents ? `${s.count}x de ${money(s.otherCents)}`
    : `1ª de ${money(s.firstCents)} + ${s.count - 1}x de ${money(s.otherCents)}`;
const percent = (bps: number) => (bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** Itens agrupados por projeto, com o mês de referência, o vencimento e o total. */
function ItemList({ link }: { link: ClientLink }) {
  const groups = new Map<string, ClientLink['items']>();
  for (const item of link.items) groups.set(item.project ?? '', [...(groups.get(item.project ?? '') ?? []), item]);
  return <div className="lj-order__charges pay-items">
    {[...groups].map(([project, items]) => <div key={project} className="pay-items__group">
      {project && <span className="pay-items__project">{project}</span>}
      {items.map((item) => <div key={item.description} className="pay-items__row">
        <span>
          {item.label ?? item.description}{item.paid ? ' · pago' : ''}
          {(item.period || item.dueDate) && <small>
            {item.kind === 'monthly' && item.period ? `Mensalidade de ${monthName(item.period)}`
              : item.kind === 'service' && item.period ? `Serviço · ${monthName(item.period)}` : ''}
            {item.kind !== 'stage' && item.period && item.dueDate ? ' · ' : ''}
            {item.dueDate ? `vence ${date(item.dueDate)}` : ''}</small>}
        </span>
        <strong>{money(item.amountCents)}</strong>
      </div>)}
    </div>)}
    <div className="pay-items__row pay-items__total"><strong>Total</strong><strong>{money(link.totalCents)}</strong></div>
  </div>;
}

/** Passo a passo do topo: o cliente entende o que vai acontecer antes de escolher. */
function HowItWorks({ link, day }: { link: ClientLink; day: number | null }) {
  const next = link.nextMonths;
  const recurring = [...(next?.monthly ?? []).map((m) => `${m.name} (${money(m.amountCents)}/mês)`),
    ...(next?.services ?? []).map((s) => `${s.name} (${money(s.amountCents)})`)];
  return <section className="pay-how" aria-labelledby="pay-how-title">
    <strong id="pay-how-title">Como funciona</strong>
    <ol>
      <li>Confira abaixo o que está sendo cobrado e o total.</li>
      <li>{link.options?.pixInstallments.length ? 'Escolha o dia do vencimento e como prefere pagar: Pix à vista, Pix parcelado ou cartão.'
        : next && !next.dayFixed ? 'Escolha o dia do vencimento e como prefere pagar: Pix ou cartão.'
          : 'Escolha como prefere pagar: Pix ou cartão.'} Os valores de cada opção já aparecem calculados.</li>
      <li>Pague por aqui mesmo. A confirmação aparece nesta página.</li>
      {recurring.length > 0 && <li>Nos próximos meses, {recurring.join(', ')}
        {day ? ` vence todo dia ${day}` : ' continua'}. No cartão a cobrança é automática; no Pix você recebe o Pix a cada vencimento.</li>}
    </ol>
  </section>;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/finance/client-links/${path}`,
    { cache: 'no-store', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(response.status === 404 ? 'Link não encontrado.'
      : MESSAGES[data.error ?? ''] ?? 'Não foi possível preparar o pagamento. Tente novamente.');
  }
  return response.json() as Promise<T>;
}

/** Copiar o código Pix e abrir o QR Code de uma cobrança. */
function PixActions({ pix }: { pix: Pix }) {
  const [copied, setCopied] = useState(false);
  return <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
    {pix.pixPayload && <button className="tf-btn" type="button" onClick={() => {
      void navigator.clipboard.writeText(pix.pixPayload!).then(() => setCopied(true));
    }}>{copied ? 'Código Pix copiado' : 'Copiar código Pix (copia e cola)'}</button>}
    {pix.paymentUrl && <a className="tf-btn" href={pix.paymentUrl} target="_blank" rel="noreferrer">Ver QR Code</a>}
  </span>;
}

const FREQUENCY: Record<string, string> = { monthly: 'mês', quarterly: 'trimestre', semiannual: 'semestre', annual: 'ano' };

/** Depois de pagar: escolher como seguem a mensalidade e os serviços nos próximos meses. */
function NextMonths({ token, recurring, onChanged, onError }: {
  token: string; recurring: NonNullable<ClientLink['recurring']>; onChanged(): void; onError(message: string): void;
}) {
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body: Record<string, string>, then?: (data: { url?: string }) => void) => {
    setBusy(true);
    try {
      const data = await call<{ url?: string }>(`${encodeURIComponent(token)}/${path}`, { method: 'POST', body: JSON.stringify(body) });
      then?.(data);
      onChanged();
    } catch (caught) { onError(caught instanceof Error ? caught.message : 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  };
  return <div className="lj-order__charges" style={{ padding: 24, display: 'grid', gap: 14, marginTop: 24 }}>
    <strong>Próximos meses</strong>
    {recurring.monthly.map((m) => <div key={m.subscriptionId} style={{ display: 'grid', gap: 8 }}>
      <span>{m.description} · R$ {formatCents(m.amountCents)} por mês</span>
      {m.state === 'chosen' || m.state === 'managed' ? <small>Forma de pagamento já definida.</small>
        : m.url ? <a className="tf-btn" href={m.url}>Escolher Pix todo mês ou cartão automático</a>
          : <button className="tf-btn" type="button" disabled={busy}
            onClick={() => void act('recurring', { subscriptionId: m.subscriptionId }, (data) => {
              if (data.url) window.location.assign(data.url);
            })}>Escolher Pix todo mês ou cartão automático</button>}
    </div>)}
    {recurring.services.map((s) => <div key={s.serviceId} style={{ display: 'grid', gap: 8 }}>
      <span>{s.name} · R$ {formatCents(s.amountCents)} por {FREQUENCY[s.frequency] ?? s.frequency} · próximo em {date(s.nextDue)}</span>
      {s.pixEachDue ? <small>Você vai receber o Pix a cada vencimento.</small>
        : <button className="tf-btn" type="button" disabled={busy}
          onClick={() => void act('service-pix', { serviceId: s.serviceId })}>Receber o Pix a cada vencimento</button>}
    </div>)}
    {recurring.monthly.length > 0 && <small>No cartão a cobrança é automática todo mês. Para desativar, é só mandar uma
      mensagem no nosso grupo do WhatsApp e a gente desativa na hora.</small>}
  </div>;
}

export default function ClientLinkPaymentPage() {
  useNoindex();
  const { token = '' } = useParams();
  const [link, setLink] = useState<ClientLink | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [count, setCount] = useState(2);
  const [day, setDay] = useState<number | null>(null);
  const [preview, setPreview] = useState<Installment[] | null>(null);
  const [option, setOption] = useState<'pix' | 'split' | 'card'>('pix');
  const [cardCount, setCardCount] = useState(1);

  const [resetting, setResetting] = useState(false);
  const [choosing, setChoosing] = useState<'pix' | 'card' | null>(null);
  const [prepStart, setPrepStart] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    try { setLink(await call<ClientLink>(encodeURIComponent(token))); setError(''); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o link.'); }
  }, [token]);

  // Gerando o Pix ou o checkout: confere a cada 2 s para a barra terminar logo.
  const preparing = !!link && link.status === 'open' && !link.schedule
    && ((link.method === 'pix' && !link.pix) || (link.method === 'card' && !link.checkoutUrl && link.checkoutState !== 'uncertain'));
  useEffect(() => { document.title = 'Pagamento — TENKA'; }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), preparing ? 2_000 : 8_000);
    return () => window.clearInterval(timer);
  }, [refresh, preparing]);

  // Prévia do calendário a cada mudança de parcelas ou dia (mesma regra do servidor).
  // Dia já definido (vencimento central ou atual da mensalidade) vem selecionado; senão, 10.
  const chosenDay = day ?? link?.nextMonths?.dueDay ?? 10;
  const splitOpen = option === 'split';
  useEffect(() => {
    if (!splitOpen) return;
    call<{ schedule: Installment[] }>(`${encodeURIComponent(token)}/installments?count=${count}&day=${chosenDay}`)
      .then((data) => setPreview(data.schedule)).catch(() => setPreview(null));
  }, [splitOpen, count, chosenDay, token]);

  const choose = async (method: 'pix' | 'card', plan?: { installments: number; day: number }) => {
    setBusy(true); setError(''); setChoosing(plan ? null : method);
    if (!plan) setPrepStart(Date.now());
    try {
      const next = await call<ClientLink>(`${encodeURIComponent(token)}/choose`, { method: 'POST', body: JSON.stringify({
        method, ...plan, ...(email.trim() ? { email: email.trim() } : {}), ...(cpfCnpj.trim() ? { cpfCnpj: cpfCnpj.trim() } : {}),
        ...(link?.nextMonths && !link.nextMonths.dayFixed ? { dueDay: chosenDay } : {}) }) });
      setLink(next);
      if (method === 'card' && next.checkoutUrl) window.location.assign(next.checkoutUrl);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível preparar o pagamento.'); }
    finally { setBusy(false); setChoosing(null); }
  };

  /** Escolheu sem querer: volta para escolher (sem pagamento no cartão / Pix ainda em aberto). */
  const backToChoice = async () => {
    setResetting(true); setError('');
    try { setLink(await call<ClientLink>(`${encodeURIComponent(token)}/reset-method`, { method: 'POST' })); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível voltar.'); }
    finally { setResetting(false); }
  };

  const next = link?.schedule?.find((s) => !s.paid);

  return <div className="tf-root pc lj" data-division="tech">
    <TabloidHeader current="/loja" />
    <main className="lj-hero lj-order" style={{ maxWidth: 760, marginInline: 'auto' }}>
      <span className="tf-ribbon">Pagamento TENKA</span>
      <h1 className="tf-display lj-order__title">{link?.status === 'paid' ? 'Pagamento confirmado.'
        : link?.schedule ? 'Seus pagamentos' : 'Suas cobranças'}</h1>
      {!link && !error && <p className="lj-hero__lead">Carregando…</p>}
      {error && <p className="lj-hero__lead" role="alert">{error}</p>}
      {link && <>
        <p className="lj-hero__lead">{link.client}{link.plan ? ` · Pix em ${link.plan.installments}x, todo dia ${link.plan.day}` : ''}</p>

        {link.schedule ? <div className="lj-order__charges" style={{ padding: 24, display: 'grid', gap: 14 }}>
          {link.schedule.map((s) => <div key={s.description} style={{ display: 'grid', gap: 6,
            opacity: s.paid ? 0.7 : 1, borderBottom: '1px solid currentColor', paddingBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span>{s.description} · vence {date(s.dueDate)}</span><strong>R$ {formatCents(s.amountCents)}</strong>
            </div>
            {s.paid ? <small>Pago</small> : s.pix ? <PixActions pix={s.pix} />
              : <small>Pix disponível a partir de {date(s.pixFrom)}{s === next ? ' · esta página avisa quando estiver pronto' : ''}</small>}
          </div>)}
        </div> : <>
          {link.status === 'open' && !link.method && <HowItWorks link={link} day={link.nextMonths ? chosenDay : null} />}
          <ItemList link={link} />
        </>}

        {link.status === 'paid' && link.recurring && (link.recurring.monthly.length > 0 || link.recurring.services.length > 0)
          && <NextMonths token={token} recurring={link.recurring} onChanged={() => void refresh()} onError={setError} />}

        {link.status === 'paid' ? <p role="status">Recebemos a confirmação do pagamento. Obrigado!</p>
          : link.status === 'revoked' ? <p role="status">Este link não está mais disponível. Fale com a equipe TENKA.</p>
            : choosing ? <PreparingBar startedAt={prepStart}
              label={choosing === 'pix' ? 'Gerando seu Pix…' : 'Preparando o pagamento com cartão…'} />
            : !link.method ? <div className="pay-choice">
              {(link.installments || (link.nextMonths && !link.nextMonths.dayFixed)) ? <div className="pay-choice__day">
                <span>Dia do vencimento{link.nextMonths ? ' (vale para os próximos meses)' : ''}</span>
                <div role="group" aria-label="Dia do vencimento">
                  {(link.nextMonths?.days ?? link.installments?.days ?? []).map((d) => <button key={d} type="button" className="tf-btn"
                    aria-pressed={chosenDay === d} onClick={() => setDay(d)}>Dia {d}</button>)}
                </div>
              </div> : link.nextMonths?.dueDay ? <p className="pay-choice__note">
                As próximas mensalidades vencem todo dia {link.nextMonths.dueDay}.</p> : null}

              <fieldset className="pay-choice__options">
                <legend>Como você prefere pagar?</legend>
                <label className="pay-option" data-selected={option === 'pix'}>
                  <input type="radio" name="pay" checked={option === 'pix'} onChange={() => setOption('pix')} />
                  <span><strong>Pix à vista</strong><small>Um Pix só, com tudo acima.</small></span>
                  <b>{money(link.options?.pix.totalCents ?? link.totalCents)}</b>
                </label>
                {link.installments && link.options && link.options.pixInstallments.length > 0
                  && <label className="pay-option" data-selected={option === 'split'}>
                    <input type="radio" name="pay" checked={option === 'split'} onChange={() => setOption('split')} />
                    <span><strong>Pix parcelado, sem acréscimo</strong>
                      <small>{splitText(link.options.pixInstallments.find((s) => s.count === count) ?? link.options.pixInstallments[0]!)}
                        {' '}· todo dia {chosenDay}</small></span>
                    <b>{money(link.totalCents)}</b>
                  </label>}
                <label className="pay-option" data-selected={option === 'card'}>
                  <input type="radio" name="pay" checked={option === 'card'} onChange={() => setOption('card')} />
                  <span><strong>Cartão de crédito{link.nextMonths?.monthly.length ? ' · mais prático' : ''}</strong>
                    <small>{link.options?.card.feeCents
                      ? `Inclui a taxa do cartão (${percent(link.options.card.feeBps)}%) de ${money(link.options.card.feeCents)}, só sobre as etapas${link.items.some((i) => i.kind && i.kind !== 'stage') ? '; mensalidade sem taxa' : ''}.`
                      : 'Sem taxa do cartão.'} Em até 6x.</small></span>
                  <b>{money(link.options?.card.totalCents ?? link.totalCents)}</b>
                </label>
              </fieldset>

              {option === 'split' && link.installments && link.options && <div className="pay-choice__detail">
                <label>Quantas parcelas?
                  <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                    {link.options.pixInstallments.map((s) => <option key={s.count} value={s.count}>
                      {splitText(s)} · total {money(s.totalCents)}</option>)}
                  </select></label>
                {preview && <ol>{preview.map((p) => <li key={p.number}>{date(p.dueDate)} · {money(p.amountCents)}</li>)}</ol>}
                <small>O Pix de cada parcela aparece nesta mesma página 7 dias antes do vencimento.</small>
              </div>}

              {option === 'card' && link.options && <div className="pay-choice__detail">
                <label>Simular parcelas
                  <select value={cardCount} onChange={(e) => setCardCount(Number(e.target.value))}>
                    {link.options.card.installments.map((s) => <option key={s.count} value={s.count}>{splitText(s)}</option>)}
                  </select></label>
                <small>Prévia sem juros. Se o parcelamento tiver juros, o Mercado Pago mostra o valor final antes de você confirmar.</small>
                {link.nextMonths && link.nextMonths.monthly.length > 0 && <p className="pay-choice__perk">
                  <strong>Por que o cartão é mais prático:</strong> depois deste pagamento você ativa a cobrança automática das
                  próximas mensalidades no cartão, todo dia {chosenDay}. Não precisa lembrar nem pagar Pix todo mês.
                </p>}
                <p className="pay-choice__note">Quer desativar a cobrança automática? É simples: mande uma mensagem no nosso grupo
                  do WhatsApp e a gente desativa na hora.</p>
              </div>}

              {link.missing.length > 0 && <div className="pay-choice__detail">
                <p>Para concluir, complete seus dados. A equipe TENKA confere antes de atualizar seu cadastro.</p>
                {link.missing.includes('email') && option === 'card' && <label>E-mail (para pagar com cartão)
                  <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
                {link.missing.includes('document') && option !== 'card' && <label>CPF ou CNPJ (para pagar com Pix)
                  <input inputMode="numeric" value={cpfCnpj} onChange={(e) => setCpfCnpj(e.target.value)} /></label>}
              </div>}

              <button className="tf-btn pay-choice__go" type="button" disabled={busy || (option === 'split' && !preview)}
                onClick={() => void (option === 'card' ? choose('card')
                  : option === 'split' ? choose('pix', { installments: count, day: chosenDay }) : choose('pix'))}>
                {option === 'card' ? 'Continuar para o cartão' : option === 'split' ? `Confirmar Pix em ${count}x` : 'Gerar Pix à vista'}
              </button>
            </div>
              : link.method === 'pix' && !link.schedule ? (link.pix ? <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
                <p>Pague o total com Pix. A confirmação aparece aqui automaticamente.</p>
                <PixActions pix={link.pix} />
                <button className="tf-btn" type="button" disabled={resetting} style={{ opacity: 0.8, justifySelf: 'start' }}
                  onClick={() => void backToChoice()}>
                  {resetting ? 'Voltando…' : 'Voltar e escolher outra forma (cartão)'}</button>
                <small>Ao voltar, este Pix é cancelado. Se já pagou, aguarde a confirmação em vez de voltar.</small>
              </div> : <PreparingBar startedAt={prepStart} label="Gerando seu Pix…" />)
                : link.method === 'card' ? (link.checkoutUrl
                  ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24, alignItems: 'center' }}>
                    <a className="tf-btn" href={link.checkoutUrl} rel="noreferrer">Continuar para o cartão</a>
                    <button className="tf-btn" type="button" disabled={resetting} style={{ opacity: 0.8 }}
                      onClick={() => void backToChoice()}>
                      {resetting ? 'Voltando…' : 'Voltar e escolher outra forma (Pix)'}</button>
                  </div>
                  : link.checkoutState === 'uncertain'
                    ? <p role="status" style={{ marginTop: 24 }}>{MESSAGES['checkout-incerto-revisao-necessaria']}</p>
                    : <PreparingBar startedAt={prepStart} label="Preparando o pagamento com cartão…" />) : null}
      </>}
    </main>
  </div>;
}

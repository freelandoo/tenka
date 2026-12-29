import { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { API_BASE_URL } from '../lib/api/client';
import { useGoogleFonts } from '../hooks/useGoogleFonts';
import { useNoindex } from '../seo/useSeo';
import { formatCents } from '../store/catalog';
import TabloidHeader from '../tabloid/TabloidHeader';
import '../tabloid/tabloid.css';
import '../pricing/precos.css';
import '../store/store.css';

interface PaymentLink {
  project: string;
  item: string;
  description: string;
  amountCents: number;
  dueDate: string | null;
  status: string;
  recurringActive?: boolean;
  method: 'pix' | 'card' | null;
  allowedMethod?: 'pix' | 'card' | null;
  checkoutState: 'open' | 'creating' | 'ready' | 'uncertain';
  checkoutUrl: string | null;
  /** Dados que faltam no cadastro do cliente e podem ser informados aqui. */
  missing?: Array<'email' | 'document'>;
}

async function loadPayment(token: string, monthly: boolean): Promise<PaymentLink> {
  const path = monthly ? 'subscription-links' : 'payment-links';
  const response = await fetch(`${API_BASE_URL}/finance/${path}/${encodeURIComponent(token)}`, {
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(response.status === 404 ? 'Link não encontrado.' : 'Não foi possível carregar a cobrança.');
  return response.json() as Promise<PaymentLink>;
}

async function choosePayment(token: string, method: 'pix' | 'card', monthly: boolean,
  contact: { email?: string; cpfCnpj?: string }): Promise<PaymentLink> {
  const path = monthly ? 'subscription-links' : 'payment-links';
  const response = await fetch(`${API_BASE_URL}/finance/${path}/${encodeURIComponent(token)}/choose`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, ...contact }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    const messages: Record<string, string> = {
      'metodo-ja-escolhido': 'Esta cobrança já tem uma forma de pagamento escolhida.',
      'cpf-cnpj-obrigatorio': 'Informe seu CPF ou CNPJ para liberar o Pix.',
      'email-obrigatorio': 'Informe seu e-mail para liberar o cartão.',
      'email-em-uso': 'Este e-mail já está em outro cadastro. Use outro ou fale com a equipe TENKA.',
      'checkout-incerto-revisao-necessaria': 'Estamos conferindo a criação deste pagamento. Fale com a equipe TENKA antes de tentar novamente.',
      'pagamento-indisponivel': 'Esta cobrança não está disponível para pagamento.',
      'assinatura-indisponivel': 'Esta mensalidade não está disponível para pagamento.',
      'cobranca-ja-emitida': 'Esta mensalidade já tem cobrança em andamento. Fale com a equipe TENKA.',
    };
    throw new Error(messages[data.error ?? '']
      ?? (data.error === 'metodo-invalido' ? 'Confira o e-mail e o CPF/CNPJ informados.'
        : 'Não foi possível preparar o pagamento. Tente novamente.'));
  }
  return response.json() as Promise<PaymentLink>;
}

export default function FinancePaymentPage() {
  useNoindex();
  useGoogleFonts('family=Hanken+Grotesk:wght@400;500;600;800&family=Montserrat:wght@800');
  const { token = '' } = useParams();
  const monthly = useLocation().pathname.startsWith('/mensalidade/');
  const [payment, setPayment] = useState<PaymentLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');

  const refresh = useCallback(async () => {
    try {
      const current = await loadPayment(token, monthly);
      setPayment(current);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o link.');
    } finally { setLoading(false); }
  }, [token, monthly]);

  useEffect(() => {
    document.title = 'Pagamento — TENKA';
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const choose = async (method: 'pix' | 'card') => {
    setBusy(true);
    setError('');
    try {
      setPayment(await choosePayment(token, method, monthly, {
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(cpfCnpj.trim() ? { cpfCnpj: cpfCnpj.trim() } : {}),
      }));
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível preparar o pagamento.'); }
    finally { setBusy(false); }
  };

  return <div className="tf-root pc lj" data-division="tech">
    <TabloidHeader />
    <main className="lj-hero lj-order" style={{ maxWidth: 760, marginInline: 'auto' }}>
      <h1 className="tf-display lj-order__title">{payment?.status === 'paid' ? 'Pagamento confirmado.'
        : payment?.status === 'authorized' ? 'Cartão autorizado.' : monthly ? 'Sua mensalidade' : 'Sua cobrança'}</h1>
      {loading && <p className="lj-hero__lead">Carregando a cobrança…</p>}
      {error && <p className="lj-hero__lead" role="alert">{error}</p>}
      {payment && <>
        <p className="lj-hero__lead">{payment.project} · {payment.item}</p>
        <div className="lj-order__charges" style={{ padding: 24 }}>
          <strong>{payment.description}</strong>
          <p>R$ {formatCents(payment.amountCents)}</p>
          <small>Vencimento: {payment.dueDate ? payment.dueDate.split('-').reverse().join('/') : 'a definir'}</small>
        </div>
        {monthly && <p>{payment.recurringActive === false && payment.method
          ? 'A recorrência está pausada ou cancelada. Uma cobrança já emitida pode continuar disponível.'
          : 'Após a primeira cobrança, esta mensalidade se repete todo mês. No cartão, a cobrança é automática; no Pix, você recebe uma cobrança em cada competência.'}</p>}
        {payment.status === 'paid' ? <p role="status">Recebemos a confirmação do pagamento.</p>
          : payment.status === 'authorized' ? <p role="status">O cartão foi autorizado. Cada mensalidade será confirmada quando o pagamento do mês for aprovado.</p>
          : !payment.dueDate ? <p role="status">A data de vencimento ainda está sendo definida. Fale com a equipe TENKA.</p>
          : !['pending', 'overdue'].includes(payment.status) ? <p role="status">Esta cobrança não está disponível para pagamento.</p>
            : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
              {!payment.method && payment.missing?.length ? <div style={{ display: 'grid', gap: 10, width: '100%' }}>
                <p>Para concluir, complete seus dados. A equipe TENKA confere antes de atualizar seu cadastro.</p>
                {payment.missing.includes('email') && <label style={{ display: 'grid', gap: 4 }}>E-mail
                  <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
                {payment.missing.includes('document') && <label style={{ display: 'grid', gap: 4 }}>CPF ou CNPJ
                  <input inputMode="numeric" value={cpfCnpj} onChange={(e) => setCpfCnpj(e.target.value)} /></label>}
              </div> : null}
              {!payment.method && <>
                {payment.allowedMethod !== 'pix' && <button className="tf-btn" type="button" disabled={busy} onClick={() => void choose('card')}>{monthly ? 'Cartão de crédito com cobrança automática' : 'Pagar com cartão de crédito'}</button>}
                {payment.allowedMethod !== 'card' && <button className="tf-btn" type="button" disabled={busy} onClick={() => void choose('pix')}>Pagar com Pix</button>}
              </>}
              {payment.method && !payment.checkoutUrl && <p role="status">{payment.checkoutState === 'uncertain'
                ? 'Estamos conferindo este pagamento. Fale com a equipe TENKA antes de tentar novamente.'
                : 'Preparando seu pagamento. Esta página atualiza automaticamente.'}</p>}
              {payment.checkoutUrl && <a className="tf-btn" href={payment.checkoutUrl} rel="noreferrer">Continuar para {payment.method === 'pix' ? 'o Pix' : 'o cartão'}</a>}
            </div>}
      </>}
    </main>
  </div>;
}

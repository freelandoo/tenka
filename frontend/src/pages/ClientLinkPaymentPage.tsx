import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { API_BASE_URL } from '../lib/api/client';
import { useNoindex } from '../seo/useSeo';
import { formatCents } from '../store/catalog';
import TabloidHeader from '../tabloid/TabloidHeader';
import '../tabloid/tabloid.css';
import '../pricing/precos.css';
import '../store/store.css';

/** Link de cobrança com várias cobranças do cliente (resposta de /finance/client-links/:token). */
interface ClientLink {
  client: string;
  items: Array<{ description: string; amountCents: number; paid: boolean }>;
  totalCents: number;
  status: 'open' | 'paid' | 'revoked';
  method: 'pix' | 'card' | null;
  checkoutState: 'open' | 'creating' | 'ready' | 'uncertain';
  pix: { paymentUrl: string | null; pixPayload: string | null } | null;
  checkoutUrl: string | null;
  missing: Array<'email' | 'document'>;
}

const MESSAGES: Record<string, string> = {
  'cpf-cnpj-obrigatorio': 'Informe seu CPF ou CNPJ para gerar o Pix.',
  'email-obrigatorio': 'Informe seu e-mail para pagar com cartão.',
  'metodo-ja-escolhido': 'A forma de pagamento deste link já foi escolhida.',
  'itens-alterados': 'Uma das cobranças mudou. Fale com a equipe TENKA para receber um link atualizado.',
  'link-indisponivel': 'Este link não está mais disponível.',
  'checkout-incerto-revisao-necessaria': 'Estamos conferindo este pagamento. Fale com a equipe TENKA antes de tentar novamente.',
  'metodo-invalido': 'Confira o e-mail e o CPF/CNPJ informados.',
};

async function request(token: string, init?: RequestInit): Promise<ClientLink> {
  const response = await fetch(`${API_BASE_URL}/finance/client-links/${encodeURIComponent(token)}${init ? '/choose' : ''}`,
    { cache: 'no-store', ...init, headers: init ? { 'Content-Type': 'application/json' } : undefined });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(response.status === 404 ? 'Link não encontrado.'
      : MESSAGES[data.error ?? ''] ?? 'Não foi possível preparar o pagamento. Tente novamente.');
  }
  return response.json() as Promise<ClientLink>;
}

export default function ClientLinkPaymentPage() {
  useNoindex();
  const { token = '' } = useParams();
  const [link, setLink] = useState<ClientLink | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try { setLink(await request(token)); setError(''); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o link.'); }
  }, [token]);

  useEffect(() => {
    document.title = 'Pagamento — TENKA';
    void refresh();
    const timer = window.setInterval(() => void refresh(), 8_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const choose = async (method: 'pix' | 'card') => {
    setBusy(true); setError('');
    try {
      const next = await request(token, { method: 'POST', body: JSON.stringify({ method,
        ...(email.trim() ? { email: email.trim() } : {}), ...(cpfCnpj.trim() ? { cpfCnpj: cpfCnpj.trim() } : {}) }) });
      setLink(next);
      if (method === 'card' && next.checkoutUrl) window.location.assign(next.checkoutUrl);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível preparar o pagamento.'); }
    finally { setBusy(false); }
  };

  return <div className="tf-root pc lj" data-division="tech">
    <TabloidHeader current="/loja" />
    <main className="lj-hero lj-order" style={{ maxWidth: 760, marginInline: 'auto' }}>
      <span className="tf-ribbon">Pagamento TENKA</span>
      <h1 className="tf-display lj-order__title">{link?.status === 'paid' ? 'Pagamento confirmado.' : 'Suas cobranças'}</h1>
      {!link && !error && <p className="lj-hero__lead">Carregando…</p>}
      {error && <p className="lj-hero__lead" role="alert">{error}</p>}
      {link && <>
        <p className="lj-hero__lead">{link.client}</p>
        <div className="lj-order__charges" style={{ padding: 24, display: 'grid', gap: 8 }}>
          {link.items.map((item) => <div key={item.description} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span>{item.description}{item.paid ? ' · pago' : ''}</span><strong>R$ {formatCents(item.amountCents)}</strong>
          </div>)}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid currentColor', paddingTop: 8 }}>
            <strong>Total</strong><strong>R$ {formatCents(link.totalCents)}</strong>
          </div>
        </div>

        {link.status === 'paid' ? <p role="status">Recebemos a confirmação do pagamento. Obrigado!</p>
          : link.status === 'revoked' ? <p role="status">Este link não está mais disponível. Fale com a equipe TENKA.</p>
            : !link.method ? <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
              {link.missing.length > 0 && <div style={{ display: 'grid', gap: 10 }}>
                <p>Para concluir, complete seus dados. A equipe TENKA confere antes de atualizar seu cadastro.</p>
                {link.missing.includes('email') && <label style={{ display: 'grid', gap: 4 }}>E-mail (para pagar com cartão)
                  <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
                {link.missing.includes('document') && <label style={{ display: 'grid', gap: 4 }}>CPF ou CNPJ (para pagar com Pix)
                  <input inputMode="numeric" value={cpfCnpj} onChange={(e) => setCpfCnpj(e.target.value)} /></label>}
              </div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                <button className="tf-btn" type="button" disabled={busy} onClick={() => void choose('pix')}>Pagar com Pix</button>
                <button className="tf-btn" type="button" disabled={busy} onClick={() => void choose('card')}>Pagar com cartão de crédito</button>
              </div>
              <small>No cartão você escolhe as parcelas no Mercado Pago; o parcelamento pode ter juros.</small>
            </div>
              : link.method === 'pix' ? (link.pix ? <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
                <p>Pague o total com Pix. A confirmação aparece aqui automaticamente.</p>
                {link.pix.pixPayload && <button className="tf-btn" type="button" onClick={() => {
                  void navigator.clipboard.writeText(link.pix!.pixPayload!).then(() => setCopied(true));
                }}>{copied ? 'Código Pix copiado' : 'Copiar código Pix (copia e cola)'}</button>}
                {link.pix.paymentUrl && <a className="tf-btn" href={link.pix.paymentUrl} target="_blank" rel="noreferrer">Ver QR Code do Pix</a>}
              </div> : <p role="status" style={{ marginTop: 24 }}>Gerando seu Pix. Esta página atualiza automaticamente.</p>)
                : link.checkoutUrl ? <a className="tf-btn" style={{ marginTop: 24 }} href={link.checkoutUrl} rel="noreferrer">Continuar para o cartão</a>
                  : <p role="status" style={{ marginTop: 24 }}>{link.checkoutState === 'uncertain'
                    ? MESSAGES['checkout-incerto-revisao-necessaria'] : 'Preparando o pagamento com cartão…'}</p>}
      </>}
    </main>
  </div>;
}

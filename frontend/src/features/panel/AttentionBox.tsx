import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BriefcaseBusiness, FileWarning, HandCoins, PackageCheck, RefreshCw } from 'lucide-react';
import { fetchClientAttention } from '../clients/clientsService';
import { fetchSiteLeads } from '../clients/siteLeadsService';
import { fetchCollections } from '../collections/collectionsService';
import { fetchReviews, latestReviews } from '../reviews/reviewsService';

const SOURCES = [
  { icon: BriefcaseBusiness, to: '/painel/comercial', area: 'contatos', one: 'contato novo para responder', many: 'contatos novos para responder',
    count: () => fetchSiteLeads().then(({ leads }) => leads.filter((lead) => lead.status === 'novo').length) },
  { icon: HandCoins, to: '/painel/atendimento?aba=cobrancas', area: 'cobranças', one: 'cobrança para avisar', many: 'cobranças para avisar',
    count: () => fetchCollections().then((items) => items.filter((item) => !item.sentAt && item.bucket !== 'mes').length) },
  { icon: PackageCheck, to: '/painel/entregas', area: 'entregas', one: 'entrega com ajuste pedido', many: 'entregas com ajuste pedido',
    count: () => fetchReviews().then((reviews) => latestReviews(reviews).filter((item) => item.decision === 'changes').length) },
  { icon: FileWarning, to: '/painel/admin/clientes', area: 'clientes', one: 'cliente sem CPF ou CNPJ', many: 'clientes sem CPF ou CNPJ',
    count: () => fetchClientAttention().then((data) => data.missingDocumentCount) },
];

/** O que espera uma decisão do administrador, cada linha levando à tela que resolve. */
export function AttentionBox() {
  /** `null` = a consulta falhou; nunca vira zero, para não parecer que está em dia. */
  const [counts, setCounts] = useState<(number | null)[]>();
  const load = useCallback(async () => {
    const results = await Promise.allSettled(SOURCES.map((source) => source.count()));
    setCounts(results.map((result) => (result.status === 'fulfilled' ? result.value : null)));
  }, []);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
  const failed = SOURCES.filter((_, index) => counts?.[index] === null).map(({ area }) => area);

  return <section className="today-box" aria-busy={!counts}>
    <header><h2>Pede atenção</h2></header>
    {!counts && <p role="status">Consultando…</p>}
    {counts && <ul className="today-attention">
      {SOURCES.map(({ icon: Icon, to, one, many }, index) => {
        const total = counts[index];
        return total ? <li key={to}><Link to={to}><Icon size={18} aria-hidden="true" />
          <span><b>{total}</b> {total === 1 ? one : many}</span><ArrowRight size={16} aria-hidden="true" /></Link></li> : null;
      })}
    </ul>}
    {counts?.every((total) => total === 0) && <p>Nada pendente agora.</p>}
    {failed.length > 0 && <button className="today-retry" onClick={() => void load()}>
      <RefreshCw size={16} /> Não consultei {failed.join(', ')}. Tentar de novo</button>}
  </section>;
}

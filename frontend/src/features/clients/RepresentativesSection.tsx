import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { formatPhoneNumber } from '../panel/format';
import { useToast } from '../panel/ToastContext';
import { RepresentativeForm } from '../whatsapp/RepresentativeForm';
import { fetchRepresentatives, removeRepresentative, type Representative } from '../whatsapp/whatsappService';

/**
 * Quem fala pelo cliente no WhatsApp além do telefone do cadastro. Esses
 * números vinculam conversas e grupos ao cliente; cobrança não usa nenhum deles.
 */
export function RepresentativesSection({ clientId }: { clientId: string }) {
  const { toast } = useToast();
  const [items, setItems] = useState<Representative[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await fetchRepresentatives(clientId));
    } catch {
      setItems([]);
    }
  }, [clientId]);

  useEffect(() => { void load(); }, [load]);

  const remove = async (rep: Representative) => {
    setBusy(rep.id);
    try {
      await removeRepresentative(clientId, rep.id);
      toast('success', 'Representante removido. Conversas já vinculadas continuam.');
      await load();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Não foi possível remover.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="client-reps" aria-labelledby={`reps-${clientId}`}>
      <h3 id={`reps-${clientId}`} className="conv-drawer__heading">Representantes no WhatsApp</h3>
      <p className="conv-drawer__hint">
        Números que falam pelo cliente além do telefone do cadastro. Contam como cliente no
        Atendimento e no Acompanhamento; cobrança continua indo só para o cadastro.
      </p>
      {items === null && <p className="conv-drawer__hint">Carregando…</p>}
      {items && items.length > 0 && (
        <ul className="conv-drawer__people">
          {items.map((rep) => (
            <li key={rep.id} className="conv-person conv-person--cliente">
              <div className="conv-person__who">
                <strong>{rep.name || formatPhoneNumber(rep.phone.replace(/^55(?=\d{10,11}$)/, ''))}</strong>
                <span>{formatPhoneNumber(rep.phone.replace(/^55(?=\d{10,11}$)/, ''))}</span>
              </div>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {rep.role && <span className="conv-person__role">{rep.role}</span>}
                <button type="button" className="panel-iconbtn" disabled={busy === rep.id}
                  aria-label={`Remover representante ${rep.name || rep.phone}`} title="Remover representante"
                  onClick={() => void remove(rep)}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <RepresentativeForm clientId={clientId} onCancel={() => setAdding(false)}
          onSaved={async ({ linkedConversations }) => {
            toast('success', linkedConversations ? 'Representante salvo e conversa vinculada.' : 'Representante salvo.');
            setAdding(false);
            await load();
          }} />
      ) : (
        <button type="button" className="panel-btn panel-btn--sm" style={{ justifySelf: 'start' }}
          onClick={() => setAdding(true)}>
          <Plus size={14} aria-hidden="true" /> Adicionar representante
        </button>
      )}
    </section>
  );
}

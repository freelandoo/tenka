import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { trackContactClick } from '../../lib/analytics';
import { originFor, siteWhatsappUrl } from '../../config/waOrigin';
import './whatsapp-drawer.css';

/**
 * Botão flutuante de WhatsApp no site todo; a gaveta fala do assunto da página.
 *
 * A gaveta abre sozinha UMA vez por sessão, no primeiro scroll — é o momento
 * em que a pessoa já decidiu ficar. Fechar vale para a sessão; o botão fica.
 * Quem já clicou para chamar não é incomodado de novo. Sem formulário: o
 * caminho é direto para a conversa (pedido do Alex — campo é atrito).
 */

const SESSION_KEY = 'tenka.wa-drawer.auto';
const SENT_KEY = 'tenka.wa-drawer.sent';
const OPEN_AFTER_PX = 160;

export const WHATSAPP_GLYPH =
  'M16.003 3C8.832 3 3 8.832 3 16.003c0 2.292.6 4.53 1.74 6.5L3 29l6.66-1.716a12.95 12.95 0 0 0 6.343 1.62h.005C23.173 28.904 29 23.072 29 15.9 29 8.73 23.174 3 16.003 3Zm0 23.71h-.004a10.77 10.77 0 0 1-5.49-1.503l-.394-.234-3.953 1.018 1.055-3.85-.257-.407a10.7 10.7 0 0 1-1.65-5.73c0-5.94 4.835-10.773 10.78-10.773 5.94 0 10.775 4.833 10.775 10.773 0 5.94-4.833 10.706-10.862 10.706Zm5.91-8.05c-.324-.162-1.917-.946-2.214-1.054-.297-.108-.513-.162-.729.162-.216.324-.837 1.054-1.026 1.27-.189.216-.378.243-.702.081-.324-.162-1.368-.504-2.606-1.608-.963-.859-1.613-1.92-1.802-2.244-.189-.324-.02-.499.142-.66.146-.145.324-.378.486-.567.162-.189.216-.324.324-.54.108-.216.054-.405-.027-.567-.081-.162-.729-1.756-.999-2.404-.263-.632-.53-.546-.729-.556l-.621-.011a1.19 1.19 0 0 0-.864.405c-.297.324-1.134 1.108-1.134 2.702s1.161 3.134 1.323 3.35c.162.216 2.285 3.49 5.536 4.894.774.334 1.378.534 1.849.683.777.247 1.484.212 2.043.129.623-.093 1.917-.784 2.188-1.54.27-.757.27-1.405.189-1.54-.08-.135-.297-.216-.621-.378Z';

function readFlag(storage: 'local' | 'session', key: string): boolean {
  try {
    return (storage === 'local' ? window.localStorage : window.sessionStorage).getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(storage: 'local' | 'session', key: string): void {
  try {
    (storage === 'local' ? window.localStorage : window.sessionStorage).setItem(key, '1');
  } catch {
    // aba anônima/bloqueada: só volta a abrir sozinha na próxima visita
  }
}

export default function WhatsAppDrawer({ source, path }: { source: string; path: string }) {
  const origin = originFor(path);
  const [open, setOpen] = useState(false);
  const drawerId = useId();

  // abre sozinha no primeiro scroll, uma vez por sessão
  useEffect(() => {
    if (readFlag('session', SESSION_KEY) || readFlag('local', SENT_KEY)) return;
    const onScroll = () => {
      if (window.scrollY < OPEN_AFTER_PX) return;
      // O aviso de cookies publica a própria altura. Os dois juntos cobrem meia tela no celular.
      if (document.documentElement.style.getPropertyValue('--consent-h')) return;
      window.removeEventListener('scroll', onScroll);
      writeFlag('session', SESSION_KEY);
      setOpen(true);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const call = () => {
    trackContactClick('whatsapp', `${source}-gaveta`, origin.code);
    writeFlag('local', SENT_KEY);
    setOpen(false);
  };

  return (
    <div className={`wa-dock${open ? ' is-open' : ''}`}>
      <div className="wa-drawer" id={drawerId} role="dialog" aria-label="Conversar no WhatsApp" aria-hidden={!open}>
        <div className="wa-drawer__panel">
          <button type="button" className="wa-drawer__close" onClick={() => setOpen(false)} aria-label="Fechar" tabIndex={open ? 0 : -1}>
            <X size={16} strokeWidth={2.5} />
          </button>
          <p className="wa-drawer__title">{origin.title}</p>
          <p className="wa-drawer__text">{origin.text}</p>
          <a
            className="wa-drawer__cta"
            href={siteWhatsappUrl(origin)}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={open ? 0 : -1}
            onClick={call}
          >
            Chamar no WhatsApp
          </a>
          <p className="wa-drawer__fine">Sem formulário e sem compromisso</p>
        </div>
      </div>

      <button
        type="button"
        className="wa-fab"
        onClick={() => {
          writeFlag('session', SESSION_KEY);
          setOpen((was) => !was);
        }}
        aria-expanded={open}
        aria-controls={drawerId}
        aria-label={open ? 'Fechar conversa do WhatsApp' : 'Conversar no WhatsApp'}
      >
        <svg viewBox="0 0 32 32" aria-hidden="true"><path d={WHATSAPP_GLYPH} /></svg>
      </button>
    </div>
  );
}

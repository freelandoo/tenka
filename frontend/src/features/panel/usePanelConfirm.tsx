import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { gestaoV2 } from './gestao';

/** Só retoma a operação que abriu a pergunta. Sair da tela cancela a decisão. */
export function usePanelConfirm(title: string, confirmLabel: string) {
  const [message, setMessage] = useState('');
  const resolve = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => () => {
    resolve.current?.(false);
    resolve.current = null;
  }, []);

  function ask(description: string) {
    if (!gestaoV2) return Promise.resolve(window.confirm(description));
    if (resolve.current) return Promise.resolve(false);
    return new Promise<boolean>(done => {
      resolve.current = done;
      setMessage(description);
    });
  }

  function answer(ok: boolean) {
    resolve.current?.(ok);
    resolve.current = null;
    setMessage('');
  }

  return {
    ask,
    question: message && <ConfirmDialog title={title} description={message} confirmLabel={confirmLabel}
      tone="danger" onConfirm={() => answer(true)} onCancel={() => answer(false)} />,
  };
}

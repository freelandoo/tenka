import { useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { gestaoV2 } from './gestao';

export function useDraftClose(dirty: boolean, busy: boolean, close: () => void) {
  const [review, setReview] = useState(false);

  function requestClose() {
    if (busy) return;
    if (gestaoV2 && dirty) setReview(true);
    else close();
  }

  return {
    requestClose,
    prompt: review && (
      <ConfirmDialog
        title="Descartar alterações?"
        description="Os dados que você ainda não salvou serão perdidos."
        cancelLabel="Continuar editando"
        confirmLabel="Descartar alterações"
        tone="danger"
        busy={busy}
        onCancel={() => setReview(false)}
        onConfirm={() => {
          setReview(false);
          close();
        }}
      />
    ),
  };
}

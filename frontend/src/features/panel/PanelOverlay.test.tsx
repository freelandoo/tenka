import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { PanelOverlay } from './PanelOverlay';
import { useDraftClose } from './useDraftClose';
import { usePanelConfirm } from './usePanelConfirm';

vi.mock('./gestao', () => ({ gestaoV2: true }));
vi.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));

function Editor() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const { requestClose, prompt } = useDraftClose(!!draft, false, () => setOpen(false));
  return <>
    <button onClick={() => setOpen(true)}>Abrir</button>
    {open && <PanelOverlay variant="drawer" labelledBy="editor-title" onClose={requestClose}>
      <h2 id="editor-title">Editar</h2>
      <button disabled>Inativo</button>
      <div hidden><input /></div>
      <input value={draft} onChange={event => setDraft(event.target.value)} />
      <button onClick={requestClose}>Sair</button>
    </PanelOverlay>}
    {prompt}
  </>;
}

const key = (key: string, shiftKey = false) => fireEvent.keyDown(document, { key, shiftKey });

describe('Painel da gestão', () => {
  it('limita o Tab, pula controles indisponíveis e devolve o foco', () => {
    render(<Editor />);
    const opener = screen.getByText('Abrir');
    opener.focus();
    fireEvent.click(opener);
    const input = screen.getByRole('textbox');
    expect(input).toHaveFocus();
    key('Tab', true);
    expect(screen.getByText('Sair')).toHaveFocus();
    key('Tab');
    expect(input).toHaveFocus();
    key('Escape');
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('protege o rascunho ao clicar fora, voltar pelo Escape e cancelar', () => {
    render(<Editor />);
    const opener = screen.getByText('Abrir');
    opener.focus();
    fireEvent.click(opener);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Orçamento' } });
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    expect(screen.getByText('Continuar editando')).toHaveFocus();
    expect(input.closest('[inert]')).not.toBeNull();
    key('Escape');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Orçamento');
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.click(screen.getByText('Sair'));
    fireEvent.click(screen.getByText('Descartar alterações'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(opener).toHaveFocus();
  });

  it('exige confirmação explícita e cancela ao sair da tela', async () => {
    const action = vi.fn();
    function Example() {
      const { ask, question } = usePanelConfirm('Continuar?', 'Confirmar');
      return <>{question}<button onClick={async () => { if (await ask('Revisar operação')) action(); }}>Iniciar</button></>;
    }
    const view = render(<Example />);
    fireEvent.click(screen.getByText('Iniciar'));
    key('Escape');
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Iniciar'));
    fireEvent.click(screen.getByText('Confirmar'));
    await Promise.resolve();
    expect(action).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Iniciar'));
    view.unmount();
    await Promise.resolve();
    expect(action).toHaveBeenCalledTimes(1);
  });
});

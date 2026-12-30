import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { gestaoV2 } from './gestao';
import gsap from 'gsap';
import { useReducedMotion } from '../../hooks/useReducedMotion';

interface PanelOverlayProps {
  /** 'modal' centraliza; 'drawer' encosta à direita. */
  variant: 'modal' | 'drawer';
  labelledBy: string;
  /** Formulários sem botão próprio no cabeçalho. */
  closeButton?: boolean;
  /** Mantém o painel montado, mas o retira da pilha visual durante um modal filho. */
  suspended?: boolean;
  /** Modal 'fluid': a largura acompanha o conteúdo (de 480 a 820px), sem rolagem lateral. */
  size?: 'default' | 'fluid';
  onClose(): void;
  children: ReactNode;
}

const stack: { layer: HTMLDivElement; returnTo: HTMLElement | null }[] = [];
let shell: HTMLElement | null = null;
let originalOverflow = '';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

function focusableIn(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.tabIndex < 0 || el.matches(':disabled, input[type=hidden]') || el.closest('[hidden],[inert]')) return false;
    for (let node: HTMLElement | null = el; node && node !== panel; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

/**
 * Overlay acessível do painel: focus trap, retorno de foco ao fechar,
 * ESC, clique no backdrop, bloqueio do scroll de fundo (inclusive contra
 * smooth scroll) e transição GSAP de entrada.
 */
export function PanelOverlay({ variant, labelledBy, closeButton, suspended = false, size = 'default', onClose, children }: PanelOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const overlay = overlayRef.current;
    const panel = panelRef.current;
    if (!overlay || !panel || suspended) return;

    if (!stack.length) {
      originalOverflow = document.body.style.overflow;
      shell = document.querySelector('.panel-shell.gestao-v2:not([inert])');
      shell?.setAttribute('inert', '');
    }
    const parent = stack.at(-1)?.layer;
    if (parent && !parent.contains(overlay)) parent.setAttribute('inert', '');
    const entry = { layer: overlay, returnTo: previouslyFocused };
    stack.push(entry);
    document.body.style.overflow = 'hidden';

    const controls = focusableIn(panel);
    (controls.find(el => el.hasAttribute('data-initial-focus')) ?? controls[0] ?? panel)
      .focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (stack.at(-1) !== entry || event.isComposing) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableIn(panel);
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        ((event.shiftKey ? items.at(-1) : items[0]) ?? panel).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    const ctx = gsap.context(() => {
      if (gestaoV2 || reducedMotion) return;
      gsap.from(overlay, { opacity: 0, duration: 0.22, ease: 'power2.out' });
      if (variant === 'drawer') {
        gsap.from(panel, { xPercent: 24, opacity: 0, duration: 0.34, ease: 'power3.out' });
      } else {
        gsap.from(panel, { y: 18, scale: 0.97, opacity: 0, duration: 0.3, ease: 'power3.out' });
      }
    });

    return () => {
      ctx.revert();
      document.removeEventListener('keydown', onKeyDown, true);
      const index = stack.indexOf(entry);
      const child = stack[index + 1];
      stack.splice(index, 1);
      if (!stack.length) {
        document.body.style.overflow = originalOverflow;
        shell?.removeAttribute('inert');
        shell = null;
      }
      if (child) {
        // Pai e confirmação podem sair juntos após o descarte.
        child.returnTo = entry.returnTo;
      } else {
        stack.at(-1)?.layer.removeAttribute('inert');
        entry.returnTo?.focus?.({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suspended]);

  const layer = (
    <div
      ref={overlayRef}
      className={`panel-overlay${gestaoV2 ? ' gestao-layer' : ''}${variant === 'drawer' ? ' panel-overlay--drawer' : ''}${suspended ? ' panel-overlay--suspended' : ''}`}
      aria-hidden={suspended || undefined}
      onMouseDown={(event) => {
        if (event.target === overlayRef.current && stack.at(-1)?.layer === overlayRef.current) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={variant === 'drawer' ? 'panel-drawer' : `panel-modal${size === 'fluid' ? ' panel-modal--fluid' : ''}`}
      >
        {children}
        {gestaoV2 && variant === 'drawer' && closeButton && (
          <button type="button" aria-label="Fechar" className="drawer-close" onClick={onClose}><X size={18} /></button>
        )}
      </div>
    </div>
  );
  return gestaoV2 ? createPortal(layer, document.body) : layer;
}

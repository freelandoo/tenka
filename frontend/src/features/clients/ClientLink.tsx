import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { gestaoV2 } from '../panel/gestao';

/** Nome do cliente que abre a ficha por cima da tela atual. Só para telas de administrador. */
export function ClientLink(props: { id: string | null | undefined; children: ReactNode; className?: string }) {
  if (!gestaoV2 || !props.id) return <>{props.children}</>;
  return <OpenProfile {...props} id={props.id} />;
}

function OpenProfile({ id, children, className = 'client-link' }: { id: string; children: ReactNode; className?: string }) {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set('ficha', id);
  return <Link className={className} to={{ search: next.toString() }} title="Abrir ficha do cliente">{children}</Link>;
}

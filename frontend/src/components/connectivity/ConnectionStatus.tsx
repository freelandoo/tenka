import { useEffect, useSyncExternalStore } from 'react';
import { activateConnectivity, dismissConnectionNotice, getConnectionState, subscribeConnection } from '../../lib/api/connectivity';
import { UNCERTAIN_MESSAGE } from '../../lib/api/transport';
const messages = {
  healthy: '',
  offline: 'Você está sem conexão. Os dados exibidos podem estar desatualizados.',
  unavailable: 'Serviço temporariamente indisponível. Seus dados em edição continuam nesta tela.',
  reconnecting: 'Verificando a conexão com o serviço. Os dados exibidos podem estar desatualizados.',
  recovered: 'Serviço disponível novamente. Os dados exibidos podem estar desatualizados; atualize quando puder.',
};
/** Sibling of the routed content: connection transitions never remount forms. */
export function ConnectionStatus({ active, monitorOnly = false }: { active: boolean; monitorOnly?: boolean }) {
  const state = useSyncExternalStore(subscribeConnection, getConnectionState);
  useEffect(() => active ? activateConnectivity() : undefined, [active]);
  if (monitorOnly || !active || (state.phase === 'healthy' && !state.uncertain)) return null;
  return (
    <aside className="panel-connection" aria-label="Conexão do painel">
      <div role="status" aria-live="polite" aria-atomic="true">
        {messages[state.phase] && <p>{messages[state.phase]}</p>}
        {state.uncertain && <p>{UNCERTAIN_MESSAGE}</p>}
      </div>
      {(state.phase === 'recovered' || state.phase === 'healthy') && (
        <button type="button" onClick={dismissConnectionNotice} aria-label="Dispensar aviso de conexão">Dispensar</button>
      )}
    </aside>
  );
}

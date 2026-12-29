import { useAdminBoardData } from '../../admin/useAdminBoardData';
import { useAuth } from '../../auth/AuthContext';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useToday } from '../hooks/useToday';
import { DailyFormModal } from './DailyFormModal';

export function NewDaily({ close, projectId }: { close(): void; projectId?: string | null }) {
  const { projects, profiles, status, refresh } = useAdminBoardData();
  const { profile } = useAuth();
  const today = useToday();
  if (status !== 'ready') return <PanelOverlay variant="modal" onClose={close} labelledBy="new-daily">
    <div className="gestao-dialog">
      <h2 id="new-daily">{status === 'error' ? 'Não foi possível abrir a diária' : 'Preparando diária…'}</h2>
      {status === 'error' && <button className="panel-btn" onClick={() => void refresh()}>Tentar novamente</button>}
      <button className="panel-btn" onClick={close}>Fechar</button>
    </div>
  </PanelOverlay>;
  return <DailyFormModal task={null} day={today} rowKey="planejamento"
    projects={projects} initialProjectId={projects.find(project => project.id === projectId)?.id}
    profiles={profiles.length || !profile ? profiles : [profile]} currentUserId={profile?.id ?? null}
    onSaved={() => window.dispatchEvent(new Event('tenka:daily-created'))} onClose={close} />;
}

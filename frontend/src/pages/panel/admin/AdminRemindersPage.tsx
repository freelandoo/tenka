import { RemindersManager } from '../../../features/reminders/RemindersManager';

/** Lembretes da empresa. Os pessoais ficam em Meu perfil. */
export default function AdminRemindersPage() {
  return <div className="settings-home">
    <header>
      <h1>Lembretes da equipe</h1>
      <p>Resumos automáticos enviados aos grupos internos. Os seus avisos pessoais ficam em Meu perfil.</p>
    </header>
    <RemindersManager />
  </div>;
}

/** A experiência atual continua disponível sem a flag, inclusive para links antigos. */
export const gestaoV2 = import.meta.env.VITE_GESTAO_V2 === 'true';

export function inProduction(project: { finalized_at: string | null; status: string }) {
  return !project.finalized_at && project.status !== 'finalizado';
}

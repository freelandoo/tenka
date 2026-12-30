/** Painel novo ligado por padrão. VITE_GESTAO_V2=false na publicação traz o anterior de volta. */
export const gestaoV2 = import.meta.env.VITE_GESTAO_V2 !== 'false';

export function inProduction(project: { finalized_at: string | null; status: string }) {
  return !project.finalized_at && project.status !== 'finalizado';
}

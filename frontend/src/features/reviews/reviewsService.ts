import { apiRequest } from '../../lib/api/client';

export interface Review {
  id: string; project_id: string; version: number; title: string; description: string; link: string;
  decision: 'approved' | 'changes' | null; feedback: string; created_at: string; reviewed_at: string | null;
  project_name: string; client_id?: string; client_name?: string; author_name?: string; reviewer_name?: string;
}

/** Mais recentes primeiro. O portal só devolve as entregas da própria conta. */
export const fetchReviews = (portal = false) =>
  apiRequest<{ reviews: Review[] }>(portal ? '/me/reviews' : '/admin/reviews').then((data) => data.reviews);

/** A versão mais nova de cada projeto: é a única que ainda pede ação. */
export function latestReviews(reviews: Review[]): Review[] {
  const seen = new Set<string>();
  return reviews.filter(({ project_id }) => !seen.has(project_id) && Boolean(seen.add(project_id)));
}

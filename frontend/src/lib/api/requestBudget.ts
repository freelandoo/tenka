/** Transport budgets audited for F2; no change to domain execution or retries. */
export function requestTimeoutMs(path: string, method: string): number | null {
  // Synchronous paginated provider scan plus per-subscription synchronization.
  // Backend has no total bound: imposing 15 s would regress existing operations.
  if (path === '/admin/finance/reconciliation' && method === 'POST') return null;
  if (path === '/admin/finance/client-links' && method === 'GET') return null; // refreshes every open link
  if (/^\/finance\/external-payments\/[^/]+\/cancel$/.test(path) && method === 'POST') return null; // scans open subscription payments
  if (/^\/(admin\/finance|finance|projects\/[^/]+\/(subscription|hosting-checkout|services|payment-plan|project-payment|recurring-billing|card-authorization)|project-payments|services|card-authorizations)/.test(path)) return 360_000;
  if (path.startsWith('/admin/store/products') && ['POST', 'PATCH'].includes(method)) return 120_000; // thumbnail <= 800 KB, base64
  if (path.startsWith('/admin/collections/invoices')) return 120_000; // PDF <= 5 MB, JSON/base64.
  if (path.startsWith('/whatsapp/') || path === '/meetings') return 60_000;
  if (path === '/auth/login') return 30_000;
  return 15_000;
}

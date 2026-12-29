import { expect, it } from 'vitest';
import { requestTimeoutMs } from './requestBudget';
import { retryAfterSeconds } from './transport';
it('records budgets for existing long operations without changing domain rules', () => {
  expect(requestTimeoutMs('/projects', 'GET')).toBe(15_000);
  expect(requestTimeoutMs('/auth/login', 'POST')).toBe(30_000);
  expect(requestTimeoutMs('/whatsapp/groups', 'GET')).toBe(60_000);
  expect(requestTimeoutMs('/admin/store/products/fictional', 'PATCH')).toBe(120_000);
  expect(requestTimeoutMs('/admin/collections/invoices', 'POST')).toBe(120_000);
  expect(requestTimeoutMs('/project-payments/fictional/charge', 'POST')).toBe(360_000);
  expect(requestTimeoutMs('/admin/finance/reconciliation', 'POST')).toBeNull();
  expect(requestTimeoutMs('/admin/finance/client-links', 'GET')).toBeNull();
  expect(requestTimeoutMs('/finance/external-payments/fictional/cancel', 'POST')).toBeNull();
});
it('supports Retry-After seconds and HTTP dates, ignoring malformed values', () => {
  expect(retryAfterSeconds('12')).toBe(12);
  expect(retryAfterSeconds('Wed, 21 Oct 2015 07:28:10 GMT', Date.parse('Wed, 21 Oct 2015 07:28:00 GMT'))).toBe(10);
  expect(retryAfterSeconds('untrusted')).toBeUndefined();
});

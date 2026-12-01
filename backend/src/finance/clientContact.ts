import { z } from 'zod';

type Query = { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> };

const repeated = (digits: string) => /^(\d)\1+$/.test(digits);

function validCpf(d: string): boolean {
  if (!/^\d{11}$/.test(d) || repeated(d)) return false;
  const check = (n: number) => {
    const mod = ([...d.slice(0, n)].reduce((t, x, i) => t + Number(x) * (n + 1 - i), 0) * 10) % 11;
    return (mod === 10 ? 0 : mod) === Number(d[n]);
  };
  return check(9) && check(10);
}

function validCnpj(d: string): boolean {
  if (!/^\d{14}$/.test(d) || repeated(d)) return false;
  const calc = (w: number[]) => {
    const r = w.reduce((t, x, i) => t + Number(d[i]) * x, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(d[12])
    && calc([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(d[13]);
}

export const onlyDigits = (value: string | null | undefined) => (value ?? '').replace(/\D/g, '');

export function isValidCpfCnpj(value: string): boolean {
  const d = onlyDigits(value);
  return d.length === 11 ? validCpf(d) : validCnpj(d);
}

/** Dados que o cliente pode informar no link Tenka quando o cadastro está incompleto. */
export const contactInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200).optional(),
  cpfCnpj: z.string().trim().max(20).refine(isValidCpfCnpj).optional(),
});

/**
 * O link é público. O CPF/CNPJ só preenche campo vazio (o Pix precisa dele e
 * ele não dá acesso a nada). O e-mail não entra no cadastro: o do cadastro
 * liga comprador da Loja ao portal do cliente. Ele vale para esta cobrança e
 * vira sugestão para a equipe aprovar.
 */
export async function applyLinkContact(
  db: Query, link: { table: 'finance_project_payment_links' | 'finance_subscription_links' | 'finance_client_links'; id: string },
  clientId: string, input: z.infer<typeof contactInput>,
): Promise<void> {
  if (input.cpfCnpj) {
    await db.query(`update public.clients set cpf_cnpj = $2
      where id = $1 and regexp_replace(cpf_cnpj, '\\D', '', 'g') = ''`, [clientId, onlyDigits(input.cpfCnpj)]);
  }
  if (input.email) {
    await db.query(`update public.${link.table} set contact_email = $2 where id = $1 and contact_email is null`,
      [link.id, input.email]);
    await db.query(
      `insert into public.client_contact_suggestions (client_id, email, source)
       select $1, $2, 'link-pagamento' from public.clients where id = $1 and trim(email) = ''
       on conflict (client_id, email) do nothing`, [clientId, input.email]);
  }
}

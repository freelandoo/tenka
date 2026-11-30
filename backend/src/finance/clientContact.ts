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
 * Completa só o que está vazio no cadastro: o link é público, então nunca
 * sobrescreve um e-mail ou documento já registrado pela equipe.
 */
export async function fillMissingClientContact(
  db: Query, clientId: string, input: z.infer<typeof contactInput>,
): Promise<'ok' | 'email-em-uso'> {
  const current = await db.query(`select 1 from public.clients where id = $1 and trim(email) = ''`, [clientId]);
  if (input.email && current.rows[0]) {
    const used = await db.query(
      `select 1 from public.clients where lower(email) = $1 and id <> $2 limit 1`, [input.email, clientId]);
    if (used.rows[0]) return 'email-em-uso';
    await db.query(`update public.clients set email = $2 where id = $1 and trim(email) = ''`,
      [clientId, input.email]);
  }
  if (input.cpfCnpj) {
    await db.query(`update public.clients set cpf_cnpj = $2
      where id = $1 and regexp_replace(cpf_cnpj, '\\D', '', 'g') = ''`, [clientId, onlyDigits(input.cpfCnpj)]);
  }
  return 'ok';
}

// Carrega .env em desenvolvimento (no Railway as variáveis já vêm do ambiente).
// Node 22 traz --env-file, mas fazemos aqui para funcionar via tsx/node sem flags.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadDotEnv(): void {
  const path = resolve(process.cwd(), '.env');
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

export const env = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** Mantem compatibilidade com provedores legados; habilite apos validar a CA. */
  databaseSslRejectUnauthorized:
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true',
  /** Railway injeta PORT; local cai para 8080. */
  port: Number(process.env.PORT ?? 8080),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  runMigrationsOnBoot: process.env.RUN_MIGRATIONS_ON_BOOT !== 'false',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  // Auth (F3). Em dev caímos num segredo fixo para não travar o boot; em
  // produção JWT_SECRET é obrigatório (validado no boot — ver assertAuthEnv).
  jwtSecret: process.env.JWT_SECRET ?? 'dev-insecure-jwt-secret-change-me',
  /** Validade do access token (curto). Aceita formato do jsonwebtoken. */
  accessTtl: process.env.ACCESS_TTL ?? '15m',
  /** Validade do refresh token (opaco), em dias. */
  refreshTtlDays: Number(process.env.REFRESH_TTL_DAYS ?? 30),
  /** Custo do bcrypt para NOVAS senhas (hashes migrados do GoTrue mantêm o seu). */
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 10),

  // --- WhatsApp / Evolution API (F9) ---------------------------------------
  // Ausentes, o painel roda igual: a aba Atendimento mostra "WhatsApp não
  // configurado" e as rotas devolvem 503. Nada quebra.
  /** URL da Evolution; projetos Railway distintos usam o domínio HTTPS do serviço. */
  evolutionUrl: (process.env.EVOLUTION_URL ?? '').trim(),
  evolutionApiKey: (process.env.EVOLUTION_API_KEY ?? '').trim(),
  /** Nome técnico da instância dentro da Evolution. */
  evolutionInstance: (process.env.EVOLUTION_INSTANCE ?? 'tenka').trim(),
  /** Segredo do header `x-webhook-secret` que a Evolution devolve para nós. */
  whatsappWebhookSecret: (process.env.WHATSAPP_WEBHOOK_SECRET ?? '').trim(),
  /** URL pública DESTE backend — é o que a Evolution chama de volta. */
  publicApiUrl: (process.env.PUBLIC_API_URL ?? '').trim(),

  // --- Google Calendar / Meet (F9) -----------------------------------------
  // OAuth de uma conta só (a agenda da TENKA): o admin autoriza uma vez em
  // /painel/configuracoes e o refresh token fica em `app_settings`.
  googleClientId: (process.env.GOOGLE_CLIENT_ID ?? '').trim(),
  googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET ?? '').trim(),
  /** Precisa bater EXATAMENTE com o redirect URI cadastrado no Google Cloud. */
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI ?? '').trim(),
  /** Fuso das reuniões criadas (o Google exige IANA, não offset). */
  meetingTimezone: (process.env.MEETING_TIMEZONE ?? 'America/Sao_Paulo').trim(),
  /** Para onde devolver o navegador ao fim do consentimento do Google. */
  panelUrl: (process.env.PANEL_URL ?? '').trim(),

  // --- Asaas (financeiro administrativo) -----------------------------------
  // A ausência da chave deixa o cadastro financeiro disponível em modo local,
  // mas impede ativar/sincronizar cobranças externas.
  asaasEnvironment: process.env.ASAAS_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
  asaasApiKey: (process.env.ASAAS_API_KEY ?? '').trim(),
  /** Token definido no webhook do Asaas e recebido em `asaas-access-token`. */
  asaasWebhookToken: (process.env.ASAAS_WEBHOOK_TOKEN ?? '').trim(),
  asaasTimeoutMs: Math.max(1_000, Number(process.env.ASAAS_TIMEOUT_MS ?? 60_000)),
  /** Chave base64 de 32 bytes para proteger tokens reutilizaveis em repouso. */
  cardTokenEncryptionKey: (process.env.CARD_TOKEN_ENCRYPTION_KEY ?? '').trim(),
  /** Links de autorizacao expiram por padrao em 72 horas. */
  cardAuthorizationLinkHours: Math.min(
    168, Math.max(1, Number(process.env.CARD_AUTHORIZATION_LINK_HOURS ?? 24)),
  ),
  /** Intervalo da conciliação automática, em horas. Zero desliga o job. */
  financeReconciliationHours: Math.max(
    0, Number(process.env.FINANCE_RECONCILIATION_HOURS ?? 6),
  ),
} as const;

export const hasDatabase = env.databaseUrl.length > 0;
export const hasAsaas = env.asaasApiKey.length > 0;

/** Em produção o segredo de JWT não pode ser o default de desenvolvimento. */
export function assertAuthEnv(): void {
  if (env.nodeEnv === 'production' && !process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET é obrigatório em produção.');
  }
}

/** Permanent startup configuration failures must never enter connection retry. */
export function assertRuntimeEnv(): void {
  const invalid = () => Object.assign(new Error('Configuração essencial inválida.'), { code: 'RUNTIME_CONFIG' });
  if (!Number.isInteger(env.port) || env.port < 1 || env.port > 65_535) throw invalid();
  try {
    const url = new URL(env.databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.pathname.slice(1)) throw invalid();
  } catch { throw invalid(); }
  if (env.nodeEnv === 'production' && (!env.jwtSecret.trim() || env.jwtSecret === 'dev-insecure-jwt-secret-change-me')) throw invalid();
  assertAuthEnv();
}

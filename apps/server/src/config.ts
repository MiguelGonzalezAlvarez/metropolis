import { RECONNECT_GRACE_MS } from '@metropolis/shared';

export interface ServerConfig {
  port: number;
  nodeEnv?: string;
  corsOrigin: string | string[];
  redisUrl?: string;
  databaseUrl?: string;
  reconnectGraceMs: number;
  botStepDelayMs: number;
  timerTickMs: number;
  actionRateLimitWindowMs: number;
  actionRateLimitMax: number;
  pushWebhookUrl?: string;
}

export interface CorsOriginPolicy {
  isProduction: boolean;
  isWildcard: boolean;
  allowedOrigins: readonly string[];
  isAllowed: (origin: string | undefined) => boolean;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function normalizeOrigin(origin: string): string {
  let result = origin.trim();
  while (result.endsWith('/')) {
    result = result.slice(0, -1);
  }
  return result;
}

export function isProductionEnv(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv?.trim().toLowerCase() === 'production';
}

export function parseCorsOrigin(
  value: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string | string[] {
  const production = isProductionEnv(nodeEnv);
  const rawEntries = (value ?? '')
    .split(',')
    .map((entry) => normalizeOrigin(entry))
    .filter(Boolean);

  if (production) {
    // Production with credentials: true must never allow or reflect wildcard '*'.
    // Return an explicit deduplicated allowlist (empty array fails closed).
    return Array.from(new Set(rawEntries.filter((entry) => entry !== '*')));
  }

  if (rawEntries.length === 0 || rawEntries.includes('*')) {
    return '*';
  }

  return Array.from(new Set(rawEntries));
}

export function createCorsOriginPolicy(
  corsOrigin: string | string[],
  nodeEnv: string | undefined = process.env.NODE_ENV,
): CorsOriginPolicy {
  const production = isProductionEnv(nodeEnv);
  const entries = (Array.isArray(corsOrigin) ? corsOrigin : corsOrigin.split(','))
    .map((entry) => normalizeOrigin(entry))
    .filter(Boolean);

  const allowWildcard =
    !production && (entries.includes('*') || (!Array.isArray(corsOrigin) && entries.length === 0));

  if (allowWildcard) {
    return {
      isProduction: false,
      isWildcard: true,
      allowedOrigins: [],
      isAllowed: () => true,
    };
  }

  const allowedOrigins = Array.from(new Set(entries.filter((entry) => entry !== '*')));
  const allowSet = new Set(allowedOrigins);

  return {
    isProduction: production,
    isWildcard: false,
    allowedOrigins,
    isAllowed: (origin: string | undefined) => {
      if (!origin) return false;
      return allowSet.has(normalizeOrigin(origin));
    },
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  return {
    port: parsePositiveInt(env.PORT, 3001),
    nodeEnv,
    corsOrigin: parseCorsOrigin(env.CORS_ORIGIN, nodeEnv),
    redisUrl: env.REDIS_URL?.trim() || undefined,
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    reconnectGraceMs: parsePositiveInt(env.RECONNECT_GRACE_MS, RECONNECT_GRACE_MS),
    botStepDelayMs: parsePositiveInt(env.BOT_STEP_DELAY_MS, 450),
    timerTickMs: parsePositiveInt(env.TIMER_TICK_MS, 1000),
    actionRateLimitWindowMs: parsePositiveInt(env.ACTION_RATE_LIMIT_WINDOW_MS, 1000),
    actionRateLimitMax: parsePositiveInt(env.ACTION_RATE_LIMIT_MAX, 12),
    pushWebhookUrl: env.PUSH_WEBHOOK_URL?.trim() || undefined,
  };
}

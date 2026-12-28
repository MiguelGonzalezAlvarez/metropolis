import { RECONNECT_GRACE_MS } from '@metropolis/shared';

export interface ServerConfig {
  port: number;
  corsOrigin: string | string[];
  redisUrl?: string;
  databaseUrl?: string;
  reconnectGraceMs: number;
  botStepDelayMs: number;
  timerTickMs: number;
  actionRateLimitWindowMs: number;
  actionRateLimitMax: number;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCorsOrigin(value: string | undefined): string | string[] {
  if (!value || value.trim() === '' || value.trim() === '*') {
    return '*';
  }
  const origins = value
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return origins.length === 1 ? origins[0]! : origins;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: parsePositiveInt(env.PORT, 3001),
    corsOrigin: parseCorsOrigin(env.CORS_ORIGIN),
    redisUrl: env.REDIS_URL?.trim() || undefined,
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    reconnectGraceMs: parsePositiveInt(env.RECONNECT_GRACE_MS, RECONNECT_GRACE_MS),
    botStepDelayMs: parsePositiveInt(env.BOT_STEP_DELAY_MS, 450),
    timerTickMs: parsePositiveInt(env.TIMER_TICK_MS, 1000),
    actionRateLimitWindowMs: parsePositiveInt(env.ACTION_RATE_LIMIT_WINDOW_MS, 1000),
    actionRateLimitMax: parsePositiveInt(env.ACTION_RATE_LIMIT_MAX, 12),
  };
}

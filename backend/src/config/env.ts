import { z } from 'zod';

/**
 * Typed error raised when backend environment variables are invalid or malformed.
 */
export class EnvConfigurationError extends Error {
  public readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = 'EnvConfigurationError';
    this.issues = issues;
  }
}

const optionalSecretSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || v.length >= 32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters when configured',
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  APP_TIMEZONE: z.string().trim().min(1).default('Asia/Kolkata'),
  DATABASE_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  DB_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(3000),
  DB_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  JWT_ACCESS_SECRET: optionalSecretSchema,
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(3).max(200).default(10),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  LOGIN_MAX_FAILED_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
});

export interface EnvConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  corsOrigin: string;
  corsOrigins: string[];
  appTimezone: string;
  databaseUrl: string | undefined;
  dbSsl: boolean;
  dbPoolMax: number;
  dbConnectTimeoutMs: number;
  dbIdleTimeoutMs: number;
  jwtAccessSecret: string | undefined;
  jwtAccessTtlSeconds: number;
  refreshTokenTtlDays: number;
  cookieSecure: boolean;
  cookieSameSite: 'lax' | 'strict' | 'none';
  loginRateLimitMax: number;
  loginRateLimitWindowMs: number;
  loginMaxFailedAttempts: number;
  loginLockoutMinutes: number;
}

/**
 * Validates and normalizes process environment variables into a strict EnvConfig.
 * Leaves missing DATABASE_URL / JWT_ACCESS_SECRET as `undefined` cleanly unless malformed.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`
    );
    throw new EnvConfigurationError(
      `Invalid backend environment configuration: ${issues.join('; ')}`,
      issues
    );
  }

  const parsed = result.data;

  if (parsed.DATABASE_URL !== undefined) {
    let url: URL;
    try {
      url = new URL(parsed.DATABASE_URL);
    } catch {
      throw new EnvConfigurationError(
        'Invalid backend environment configuration: DATABASE_URL must be a valid URI (postgresql://user:pass@host:5432/dbname)',
        ['DATABASE_URL: Invalid URL syntax']
      );
    }
    if (
      (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') ||
      !url.hostname
    ) {
      throw new EnvConfigurationError(
        'Invalid backend environment configuration: DATABASE_URL must use postgres:// or postgresql:// with a valid hostname',
        ['DATABASE_URL: Unsupported protocol or missing hostname']
      );
    }
  }

  const corsOrigins = parsed.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (corsOrigins.length === 0) {
    throw new EnvConfigurationError(
      'Invalid backend environment configuration: CORS_ORIGIN must include at least one origin',
      ['CORS_ORIGIN: Empty after parsing']
    );
  }

  const cookieSecure =
    parsed.COOKIE_SECURE === 'auto'
      ? parsed.NODE_ENV === 'production'
      : parsed.COOKIE_SECURE === 'true';

  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    corsOrigin: corsOrigins[0],
    corsOrigins,
    appTimezone: parsed.APP_TIMEZONE,
    databaseUrl: parsed.DATABASE_URL,
    dbSsl: parsed.DB_SSL,
    dbPoolMax: parsed.DB_POOL_MAX,
    dbConnectTimeoutMs: parsed.DB_CONNECT_TIMEOUT_MS,
    dbIdleTimeoutMs: parsed.DB_IDLE_TIMEOUT_MS,
    jwtAccessSecret: parsed.JWT_ACCESS_SECRET,
    jwtAccessTtlSeconds: parsed.JWT_ACCESS_TTL_SECONDS,
    refreshTokenTtlDays: parsed.REFRESH_TOKEN_TTL_DAYS,
    cookieSecure,
    cookieSameSite: parsed.COOKIE_SAME_SITE,
    loginRateLimitMax: parsed.LOGIN_RATE_LIMIT_MAX,
    loginRateLimitWindowMs: parsed.LOGIN_RATE_LIMIT_WINDOW_MS,
    loginMaxFailedAttempts: parsed.LOGIN_MAX_FAILED_ATTEMPTS,
    loginLockoutMinutes: parsed.LOGIN_LOCKOUT_MINUTES,
  };
}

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
});

export interface EnvConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  corsOrigin: string;
  appTimezone: string;
  databaseUrl: string | undefined;
  dbSsl: boolean;
  dbPoolMax: number;
  dbConnectTimeoutMs: number;
  dbIdleTimeoutMs: number;
}

/**
 * Validates and normalizes process environment variables into a strict EnvConfig.
 * Leaves missing DATABASE_URL as `undefined` so missing DB config is surfaced cleanly;
 * throws EnvConfigurationError if a non-empty DATABASE_URL is malformed.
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

  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    corsOrigin: parsed.CORS_ORIGIN,
    appTimezone: parsed.APP_TIMEZONE,
    databaseUrl: parsed.DATABASE_URL,
    dbSsl: parsed.DB_SSL,
    dbPoolMax: parsed.DB_POOL_MAX,
    dbConnectTimeoutMs: parsed.DB_CONNECT_TIMEOUT_MS,
    dbIdleTimeoutMs: parsed.DB_IDLE_TIMEOUT_MS,
  };
}

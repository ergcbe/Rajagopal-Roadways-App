import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import type { EnvConfig } from '../config/env.js';
import { getIstDateString } from '../utils/istDate.js';

export interface QueryableClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<T>>;
}

export interface ManagedClient extends QueryableClient {
  release(): void;
}

export interface PoolLike extends QueryableClient {
  connect(): Promise<ManagedClient>;
  end(): Promise<void>;
}

export type DatabaseHealthStatus =
  | {
      configured: false;
      status: 'not_configured';
      driver: 'pg (pure-js)';
      latencyMs: null;
      databaseName: null;
      serverVersion: null;
      istDate: string;
      message: string;
    }
  | {
      configured: true;
      status: 'connected';
      driver: 'pg (pure-js)';
      latencyMs: number;
      databaseName: string;
      serverVersion: string;
      istDate: string;
      message: string;
    }
  | {
      configured: true;
      status: 'error';
      driver: 'pg (pure-js)';
      latencyMs: number;
      databaseName: null;
      serverVersion: null;
      istDate: string;
      code: string | null;
      message: string;
    };

export interface DatabaseClient {
  readonly isConfigured: boolean;
  checkHealth(): Promise<DatabaseHealthStatus>;
  withTransaction<T>(fn: (client: QueryableClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface HealthQueryRow extends QueryResultRow {
  db_name: string;
  server_version: string;
  ist_date: string;
}

/**
 * Strips any credentials embedded in PostgreSQL URLs or error text before returning or logging.
 */
function sanitizeDatabaseError(err: unknown): { code: string | null; message: string } {
  if (!(err instanceof Error)) {
    return { code: null, message: 'Unknown PostgreSQL connection error.' };
  }
  const pgErr = err as Error & { code?: string };
  const redacted = err.message.replace(
    /postgres(?:ql)?:\/\/([^:\s]+):([^@\s]+)@/gi,
    'postgresql://$1:***@'
  );
  return {
    code: typeof pgErr.code === 'string' ? pgErr.code : null,
    message: redacted || 'PostgreSQL connection failed.',
  };
}

export interface CreateDatabaseClientOptions {
  /** Optional PostgreSQL search_path applied transactionally via SET LOCAL search_path (e.g. 'test_isolated, extensions'). */
  searchPath?: string;
}

const VALID_SEARCH_PATH = /^[a-z_][a-z0-9_]*(?:,\s*[a-z_][a-z0-9_]*)*$/;

/**
 * Creates a pure-JS pg database wrapper. When DATABASE_URL is absent, missing DB config
 * is surfaced cleanly via checkHealth() and explicit errors on transactional calls.
 */
export function createDatabaseClient(
  env: Pick<EnvConfig, 'databaseUrl' | 'dbSsl' | 'dbPoolMax' | 'dbConnectTimeoutMs' | 'dbIdleTimeoutMs'>,
  injectedPool?: PoolLike,
  options: CreateDatabaseClientOptions = {}
): DatabaseClient {
  if (options.searchPath && !VALID_SEARCH_PATH.test(options.searchPath)) {
    throw new Error(`Invalid PostgreSQL search_path: "${options.searchPath}"`);
  }

  let closed = false;

  const pool: PoolLike | null =
    injectedPool ??
    (env.databaseUrl
      ? new Pool({
          connectionString: env.databaseUrl,
          max: env.dbPoolMax,
          connectionTimeoutMillis: env.dbConnectTimeoutMs,
          idleTimeoutMillis: env.dbIdleTimeoutMs,
          ssl: env.dbSsl ? { rejectUnauthorized: false } : false,
        })
      : null);

  return {
    isConfigured: pool !== null,

    async checkHealth(): Promise<DatabaseHealthStatus> {
      const istDate = getIstDateString();
      if (!pool) {
        return {
          configured: false,
          status: 'not_configured',
          driver: 'pg (pure-js)',
          latencyMs: null,
          databaseName: null,
          serverVersion: null,
          istDate,
          message:
            'DATABASE_URL is not configured. Copy backend/.env.example to backend/.env and set DATABASE_URL to test PostgreSQL connectivity.',
        };
      }

      const started = performance.now();
      try {
        const result = await pool.query<HealthQueryRow>(
          `SELECT
             current_database() AS db_name,
             version() AS server_version,
             TO_CHAR(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS ist_date`
        );
        const latencyMs = Math.max(0, Math.round(performance.now() - started));
        const row = result.rows[0];
        return {
          configured: true,
          status: 'connected',
          driver: 'pg (pure-js)',
          latencyMs,
          databaseName: row?.db_name ?? 'unknown',
          serverVersion: row?.server_version ?? 'PostgreSQL',
          istDate: row?.ist_date ?? istDate,
          message: 'PostgreSQL connection verified.',
        };
      } catch (err) {
        const latencyMs = Math.max(0, Math.round(performance.now() - started));
        const sanitized = sanitizeDatabaseError(err);
        return {
          configured: true,
          status: 'error',
          driver: 'pg (pure-js)',
          latencyMs,
          databaseName: null,
          serverVersion: null,
          istDate,
          code: sanitized.code,
          message: sanitized.message,
        };
      }
    },

    async withTransaction<T>(fn: (client: QueryableClient) => Promise<T>): Promise<T> {
      if (!pool) {
        throw new Error(
          'PostgreSQL database is not configured (DATABASE_URL missing); cannot open transaction.'
        );
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (options.searchPath) {
          await client.query(`SET LOCAL search_path TO ${options.searchPath}`);
        }
        const value = await fn(client);
        await client.query('COMMIT');
        return value;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore secondary rollback errors
        }
        throw err;
      } finally {
        client.release();
      }
    },

    async close(): Promise<void> {
      if (pool && !closed) {
        closed = true;
        await pool.end();
      }
    },
  };
}

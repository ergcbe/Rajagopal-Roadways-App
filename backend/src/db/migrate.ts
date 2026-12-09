import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { parseEnv } from '../config/env.js';

export interface MigrationExecutionRecord {
  filename: string;
  sha256: string;
  status: 'applied' | 'skipped';
  durationMs: number;
}

export interface MigrationRunResult {
  schema: string;
  executedAt: string;
  records: MigrationExecutionRecord[];
  appliedCount: number;
  skippedCount: number;
}

export interface RunMigrationsOptions {
  schema?: string;
  migrationsDir?: string;
}

const VALID_SCHEMA_PATTERN = /^[a-z_][a-z0-9_]*$/;

export function assertValidSchemaName(schema: string): string {
  if (!VALID_SCHEMA_PATTERN.test(schema)) {
    throw new Error(`Invalid PostgreSQL schema identifier: "${schema}"`);
  }
  return schema;
}

export async function runMigrations(
  pool: Pool,
  options: RunMigrationsOptions = {}
): Promise<MigrationRunResult> {
  const schema = assertValidSchemaName(options.schema ?? 'public');
  const currentFileDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(
    options.migrationsDir ?? join(currentFileDir, '..', '..', 'migrations')
  );

  const dirEntries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = dirEntries
    .filter((entry) => entry.isFile() && /^\d{3}_.*\.sql$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  if (sqlFiles.length === 0) {
    throw new Error(`No migration SQL files found in ${migrationsDir}`);
  }

  const records: MigrationExecutionRecord[] = [];
  let appliedCount = 0;
  let skippedCount = 0;

  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await client.query(`SET search_path TO "${schema}", extensions`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS "${schema}".schema_migrations (
        filename        TEXT PRIMARY KEY,
        sha256_checksum CHAR(64) NOT NULL,
        executed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    for (const filename of sqlFiles) {
      const startedAt = Date.now();
      const fullPath = join(migrationsDir, filename);
      const sqlContent = await readFile(fullPath, 'utf8');
      const sha256 = createHash('sha256').update(sqlContent, 'utf8').digest('hex');

      const existing = await client.query<{ sha256_checksum: string }>(
        `SELECT sha256_checksum FROM "${schema}".schema_migrations WHERE filename = $1`,
        [filename]
      );

      if (existing.rows.length > 0) {
        const recordedHash = existing.rows[0].sha256_checksum;
        if (recordedHash !== sha256) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${filename} in schema "${schema}" (expected ${recordedHash}, got ${sha256}). Refusing to proceed.`
          );
        }
        skippedCount += 1;
        records.push({
          filename,
          sha256,
          status: 'skipped',
          durationMs: Date.now() - startedAt,
        });
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(`SET LOCAL search_path TO "${schema}", extensions`);
        await client.query(sqlContent);
        await client.query(
          `INSERT INTO "${schema}".schema_migrations (filename, sha256_checksum) VALUES ($1, $2)`,
          [filename, sha256]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Migration ${filename} failed in schema "${schema}": ${message}`);
      }

      appliedCount += 1;
      records.push({
        filename,
        sha256,
        status: 'applied',
        durationMs: Date.now() - startedAt,
      });
    }
  } finally {
    client.release();
  }

  return {
    schema,
    executedAt: new Date().toISOString(),
    records,
    appliedCount,
    skippedCount,
  };
}

async function main(): Promise<void> {
  const schemaArg = process.argv.find((arg) => arg.startsWith('--schema='));
  const schema = assertValidSchemaName(schemaArg ? schemaArg.slice('--schema='.length) : 'public');
  const env = parseEnv(process.env);

  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not configured in backend/.env.');
  }

  const pool = new Pool({
    connectionString: env.databaseUrl,
    max: env.dbPoolMax,
    connectionTimeoutMillis: env.dbConnectTimeoutMs,
    idleTimeoutMillis: env.dbIdleTimeoutMs,
    ssl: env.dbSsl ? { rejectUnauthorized: false } : false,
  });

  try {
    const result = await runMigrations(pool, { schema });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[migrate] Error: ${message}`);
    process.exit(1);
  });
}

import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../config/env.js';
import { createDatabaseClient, type PoolLike } from './pool.js';

describe('createDatabaseClient', () => {
  it('reports not_configured cleanly when DATABASE_URL is absent and guards transactions', async () => {
    const env = parseEnv({});
    const db = createDatabaseClient(env);

    expect(db.isConfigured).toBe(false);
    const health = await db.checkHealth();
    expect(health.configured).toBe(false);
    expect(health.status).toBe('not_configured');
    expect(health.message).toContain('DATABASE_URL is not configured');

    await expect(db.withTransaction(async () => 'ok')).rejects.toThrow(
      'PostgreSQL database is not configured'
    );
  });

  it('reports connected with database details when PostgreSQL query succeeds', async () => {
    const env = parseEnv({
      DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:5432/rajagopal_roadways_dev',
    });
    const fakePool: PoolLike = {
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            db_name: 'rajagopal_roadways_dev',
            server_version: 'PostgreSQL 16.4',
            ist_date: '2026-12-09',
          },
        ],
      }),
      connect: vi.fn(),
      end: vi.fn().mockResolvedValue(undefined),
    };

    const db = createDatabaseClient(env, fakePool);
    const health = await db.checkHealth();

    expect(health.status).toBe('connected');
    if (health.status === 'connected') {
      expect(health.databaseName).toBe('rajagopal_roadways_dev');
      expect(health.serverVersion).toBe('PostgreSQL 16.4');
      expect(health.istDate).toBe('2026-12-09');
      expect(health.driver).toBe('pg (pure-js)');
    }
    await db.close();
    expect(fakePool.end).toHaveBeenCalledTimes(1);
  });

  it('masks credentials when reporting connection errors', async () => {
    const env = parseEnv({
      DATABASE_URL: 'postgresql://postgres:topsecret@127.0.0.1:5432/rajagopal_roadways_dev',
    });
    const dbErr = Object.assign(
      new Error('Failed postgresql://postgres:topsecret@127.0.0.1:5432/rajagopal_roadways_dev'),
      { code: 'ECONNREFUSED' }
    );
    const fakePool: PoolLike = {
      query: vi.fn().mockRejectedValue(dbErr),
      connect: vi.fn(),
      end: vi.fn().mockResolvedValue(undefined),
    };

    const db = createDatabaseClient(env, fakePool);
    const health = await db.checkHealth();

    expect(health.status).toBe('error');
    if (health.status === 'error') {
      expect(health.code).toBe('ECONNREFUSED');
      expect(health.message).not.toContain('topsecret');
      expect(health.message).toContain('***@');
    }
  });

  it('commits on success and rolls back + releases on failure in withTransaction', async () => {
    const env = parseEnv({
      DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:5432/rajagopal_roadways_dev',
    });
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const fakePool: PoolLike = {
      query: vi.fn(),
      connect: vi.fn().mockResolvedValue({ query, release }),
      end: vi.fn(),
    };

    const db = createDatabaseClient(env, fakePool);

    const okResult = await db.withTransaction(async () => 42);
    expect(okResult).toBe(42);
    expect(query.mock.calls.map((c) => c[0])).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledTimes(1);

    query.mockClear();
    release.mockClear();

    await expect(
      db.withTransaction(async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect(query.mock.calls.map((c) => c[0])).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDatabaseClient, type PoolLike } from './db/pool.js';

describe('Fastify backend integration (/health & /health/db)', () => {
  it('GET /health returns 200 with not_configured DB telemetry and GET /health/db returns 503 when DATABASE_URL is missing', async () => {
    const env = parseEnv({ NODE_ENV: 'test' });
    const app = await buildApp({ env });

    const healthRes = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const body = healthRes.json();
    expect(body.status).toBe('ok');
    expect(body.stage).toBe('5B.2-D1');
    expect(body.timezone).toBe('Asia/Kolkata');
    expect(body.database.configured).toBe(false);
    expect(body.database.status).toBe('not_configured');

    const dbRes = await app.inject({ method: 'GET', url: '/health/db' });
    expect(dbRes.statusCode).toBe(503);
    expect(dbRes.json().status).toBe('unavailable');

    await app.close();
  });

  it('GET /health and GET /health/db return 200 when PostgreSQL responds cleanly', async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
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
    const app = await buildApp({ env, db });

    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().database.status).toBe('connected');
    expect(healthRes.json().database.databaseName).toBe('rajagopal_roadways_dev');

    const dbRes = await app.inject({ method: 'GET', url: '/health/db' });
    expect(dbRes.statusCode).toBe(200);
    expect(dbRes.json().status).toBe('ok');

    await app.close();
    expect(fakePool.end).toHaveBeenCalledTimes(1);
  });

  it('GET /health returns 200 (degraded DB telemetry) and GET /health/db returns 503 when PostgreSQL is unreachable', async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:5999/rajagopal_roadways_dev',
    });
    const fakePool: PoolLike = {
      query: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5999'), { code: 'ECONNREFUSED' })),
      connect: vi.fn(),
      end: vi.fn().mockResolvedValue(undefined),
    };
    const db = createDatabaseClient(env, fakePool);
    const app = await buildApp({ env, db });

    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().database.status).toBe('error');
    expect(healthRes.json().database.code).toBe('ECONNREFUSED');

    const dbRes = await app.inject({ method: 'GET', url: '/health/db' });
    expect(dbRes.statusCode).toBe(503);
    expect(dbRes.json().database.status).toBe('error');

    await app.close();
  });
});

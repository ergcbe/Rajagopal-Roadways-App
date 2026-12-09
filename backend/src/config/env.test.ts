import { describe, expect, it } from 'vitest';
import { EnvConfigurationError, parseEnv } from './env.js';

describe('parseEnv', () => {
  it('provides clean defaults and leaves missing DATABASE_URL undefined', () => {
    const cfg = parseEnv({});
    expect(cfg.nodeEnv).toBe('development');
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.port).toBe(3001);
    expect(cfg.corsOrigin).toBe('http://localhost:5173');
    expect(cfg.appTimezone).toBe('Asia/Kolkata');
    expect(cfg.databaseUrl).toBeUndefined();
    expect(cfg.dbSsl).toBe(false);
  });

  it('treats blank DATABASE_URL as missing configuration rather than crashing', () => {
    const cfg = parseEnv({ DATABASE_URL: '   ', PORT: '3005' });
    expect(cfg.databaseUrl).toBeUndefined();
    expect(cfg.port).toBe(3005);
  });

  it('accepts valid postgresql:// and postgres:// URLs', () => {
    const cfg = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:5432/rajagopal_roadways_dev',
      DB_SSL: 'true',
      DB_POOL_MAX: '20',
    });
    expect(cfg.nodeEnv).toBe('production');
    expect(cfg.databaseUrl).toBe(
      'postgresql://postgres:secret@127.0.0.1:5432/rajagopal_roadways_dev'
    );
    expect(cfg.dbSsl).toBe(true);
    expect(cfg.dbPoolMax).toBe(20);
  });

  it('throws EnvConfigurationError on malformed DATABASE_URL or unsupported protocol', () => {
    expect(() => parseEnv({ DATABASE_URL: 'not-a-valid-url' })).toThrow(
      EnvConfigurationError
    );
    expect(() =>
      parseEnv({ DATABASE_URL: 'mysql://user:pass@localhost:3306/db' })
    ).toThrow(EnvConfigurationError);
    expect(() => parseEnv({ PORT: '99999' })).toThrow(EnvConfigurationError);
    expect(() => parseEnv({ JWT_ACCESS_SECRET: 'too-short' })).toThrow(EnvConfigurationError);
  });

  it('normalizes Stage 5B.2-D3 auth/session defaults and multi-origin CORS lists', () => {
    const prodCfg = parseEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.rajagopal.in, http://localhost:5173',
      JWT_ACCESS_SECRET: 'prod-secret-key-at-least-32-characters-long',
    });
    expect(prodCfg.corsOrigins).toEqual(['https://app.rajagopal.in', 'http://localhost:5173']);
    expect(prodCfg.cookieSecure).toBe(true);
    expect(prodCfg.jwtAccessTtlSeconds).toBe(900);
    expect(prodCfg.refreshTokenTtlDays).toBe(7);
    expect(prodCfg.loginMaxFailedAttempts).toBe(5);
  });
});

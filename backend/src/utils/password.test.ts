import { describe, expect, it } from 'vitest';
import {
  assertPasswordPolicy,
  constantTimeHexEqual,
  generateOpaqueTokenSecret,
  hashPassword,
  hashRefreshSecret,
  verifyPassword,
  verifyPasswordConstantTime,
} from './password.js';

describe('Password & Token Cryptographic Helpers (Node crypto)', () => {
  it('hashes passwords with scrypt and unique random salts', async () => {
    const hashA = await hashPassword('StrongPass#2026');
    const hashB = await hashPassword('StrongPass#2026');

    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword('StrongPass#2026', hashA)).toBe(true);
    expect(await verifyPassword('WrongPass#2026', hashA)).toBe(false);
  });

  it('rejects weak passwords and malformed scrypt strings cleanly', async () => {
    expect(() => assertPasswordPolicy('short')).toThrow();
    expect(await verifyPassword('StrongPass#2026', 'invalid-hash-format')).toBe(false);
    expect(await verifyPasswordConstantTime('any-password', null)).toBe(false);
  });

  it('generates opaque refresh secrets and compares SHA-256 digests safely', () => {
    const secretA = generateOpaqueTokenSecret();
    const secretB = generateOpaqueTokenSecret();
    const digestA = hashRefreshSecret(secretA);
    const digestB = hashRefreshSecret(secretB);

    expect(secretA.length).toBeGreaterThanOrEqual(40);
    expect(digestA).toMatch(/^[a-f0-9]{64}$/);
    expect(constantTimeHexEqual(digestA, hashRefreshSecret(secretA))).toBe(true);
    expect(constantTimeHexEqual(digestA, digestB)).toBe(false);
  });
});

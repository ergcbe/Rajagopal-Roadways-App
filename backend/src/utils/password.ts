import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 8;

// Pre-computed salt/digest shape used when verifying an unknown employee_code to keep CPU timing uniform.
const DUMMY_SALT_B64 = Buffer.alloc(SALT_LENGTH, 0x5a).toString('base64');
const DUMMY_HASH_B64 = Buffer.alloc(KEY_LENGTH, 0xa5).toString('base64');
const DUMMY_SCRYPT_RECORD = `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${DUMMY_SALT_B64}$${DUMMY_HASH_B64}`;

function deriveScryptKey(
  password: string,
  salt: Buffer,
  n: number,
  r: number,
  p: number,
  keyLen: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLen, { N: n, r, p, maxmem: SCRYPT_MAXMEM }, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derived);
    });
  });
}

/** Validates minimum password strength rules for account creation and resets. */
export function assertPasswordPolicy(password: string): void {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }
  if (password.length > 128) {
    throw new Error('Password must not exceed 128 characters.');
  }
}

/** Hashes a password with Node.js crypto.scrypt and a 16-byte random salt. */
export async function hashPassword(password: string): Promise<string> {
  assertPasswordPolicy(password);
  const salt = randomBytes(SALT_LENGTH);
  const derived = await deriveScryptKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, KEY_LENGTH);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/** Verifies a plaintext password against a serialized scrypt hash using timingSafeEqual. */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || n < 1024 || !Number.isInteger(r) || r < 1 || !Number.isInteger(p) || p < 1) {
    return false;
  }

  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (salt.length < 8 || expected.length < 16) {
    return false;
  }

  const actual = await deriveScryptKey(password, salt, n, r, p, expected.length);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

/** Performs constant-work verification even when no user record exists for the submitted code. */
export async function verifyPasswordConstantTime(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash) {
    await verifyPassword(password || 'placeholder-password', DUMMY_SCRYPT_RECORD);
    return false;
  }
  return verifyPassword(password, storedHash);
}

/** Generates a 32-byte cryptographically random opaque secret for refresh tokens. */
export function generateOpaqueTokenSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** Hashes an opaque refresh token secret with SHA-256 hex (raw secrets are never persisted). */
export function hashRefreshSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** Constant-time equality comparison for equal-format SHA-256 hex digests. */
export function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

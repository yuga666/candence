import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret, loadKey } from './vault';

const key = randomBytes(32);
const AAD = 'user-1:x';

describe('token vault (AES-256-GCM)', () => {
  it('round-trips a secret', () => {
    expect(decryptSecret(encryptSecret('tok_abc', key, AAD), key, AAD)).toBe('tok_abc');
  });

  it('never stores plaintext and uses a fresh IV each time', () => {
    const a = encryptSecret('tok_abc', key, AAD);
    const b = encryptSecret('tok_abc', key, AAD);
    expect(a).not.toContain('tok_abc');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
  });

  it('rejects a tampered ciphertext', () => {
    const enc = encryptSecret('tok_abc', key, AAD);
    const parts = enc.split('.');
    const ct = Buffer.from(parts[3], 'base64url');
    ct[0] ^= 1;
    parts[3] = ct.toString('base64url');
    expect(() => decryptSecret(parts.join('.'), key, AAD)).toThrow();
  });

  it('rejects a token moved to another user or platform (AAD binding)', () => {
    const enc = encryptSecret('tok_abc', key, AAD);
    expect(() => decryptSecret(enc, key, 'user-2:x')).toThrow();
  });

  it('rejects the wrong key', () => {
    const enc = encryptSecret('tok_abc', key, AAD);
    expect(() => decryptSecret(enc, randomBytes(32), AAD)).toThrow();
  });

  it('loads a 32-byte base64 key and refuses anything else', () => {
    expect(loadKey(key.toString('base64')).equals(key)).toBe(true);
    expect(() => loadKey(undefined)).toThrow(/TOKEN_ENCRYPTION_KEY/);
    expect(() => loadKey(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });
});

// Encrypts OAuth tokens before they touch the database (AES-256-GCM).
// Format: v1.<iv>.<auth tag>.<ciphertext>, each part base64url.
// The AAD binds a ciphertext to its row (owner + platform), so a token copied
// into another user's row fails to decrypt instead of granting access.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function loadKey(b64: string | undefined): Buffer {
  if (!b64) throw new Error('TOKEN_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32');
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must decode to 32 bytes (openssl rand -base64 32).');
  return key;
}

export function encryptSecret(plaintext: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), ct].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

export function decryptSecret(blob: string, key: Buffer, aad: string): string {
  const [version, iv, tag, ct] = blob.split('.');
  if (version !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unrecognised encrypted token format.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

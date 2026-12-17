// PKCE (RFC 7636) and OAuth state helpers. Server-side only (node:crypto).
import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes -> 43 base64url chars, all in the RFC's unreserved set. */
export const createVerifier = () => randomBytes(32).toString('base64url');

export const challengeS256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** Anti-CSRF state. Only its hash is stored, so a database read can't replay a login. */
export const createState = () => randomBytes(32).toString('base64url');

export const hashState = (state: string) => createHash('sha256').update(state).digest('hex');

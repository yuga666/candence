import { describe, expect, it } from 'vitest';
import { challengeS256, createState, createVerifier, hashState } from './pkce';

describe('PKCE', () => {
  it('matches the RFC 7636 appendix B S256 vector', () => {
    expect(challengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('creates a 43+ char unreserved verifier, unique each call', () => {
    const v = createVerifier();
    expect(v).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(createVerifier()).not.toBe(v);
  });

  it('creates unguessable state and hashes it for storage', () => {
    const s = createState();
    expect(s.length).toBeGreaterThanOrEqual(43);
    expect(hashState(s)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashState(s)).not.toBe(s);
  });
});

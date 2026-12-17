import { describe, expect, it } from 'vitest';
import { callbackRedirect, parsePlatform } from './callback';

describe('parsePlatform', () => {
  it('accepts known platforms only', () => {
    expect(parsePlatform('linkedin')).toBe('linkedin');
    expect(parsePlatform('../etc')).toBeNull();
    expect(parsePlatform(undefined)).toBeNull();
  });
});

describe('callbackRedirect', () => {
  it('always lands on the app settings page (no open redirect)', () => {
    const u = new URL(callbackRedirect('https://cadence.example', { ok: true, platform: 'x', accountName: '@yuga' }));
    expect(u.origin).toBe('https://cadence.example');
    expect(u.hash).toBe('#/settings');
    expect(u.searchParams.get('connected')).toBe('x');
  });
  it('carries the error message', () => {
    const u = new URL(callbackRedirect('https://cadence.example/', { ok: false, message: 'expired' }));
    expect(u.searchParams.get('connect_error')).toBe('expired');
  });
});

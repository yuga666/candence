import { describe, expect, it } from 'vitest';
import { connectionStatus, readConnectParams } from './connections';


describe('connectionStatus', () => {
  it('not connected without a row', () => expect(connectionStatus(undefined)).toBe('not_connected'));
  it('expired when the server marked it so', () => expect(connectionStatus({ status: 'expired', expires_at: null })).toBe('expired'));
  it('connected for non-expiring or refreshable tokens', () => {
    expect(connectionStatus({ status: 'active', expires_at: null })).toBe('connected');
    expect(connectionStatus({ status: 'active', expires_at: '2026-12-17T01:00:00Z' })).toBe('connected');
  });
});

describe('readConnectParams', () => {
  it('reads and strips the callback params', () => {
    expect(readConnectParams('?connected=x')).toEqual({ connected: 'x', error: null });
    expect(readConnectParams('?connect_error=Nope')).toEqual({ connected: null, error: 'Nope' });
    expect(readConnectParams('?connected=evil')).toEqual({ connected: null, error: null });
  });
});

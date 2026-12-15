import { describe, expect, it } from 'vitest';
import { buildUtmUrl } from './utm';

describe('buildUtmUrl', () => {
  it('adds the filled UTM fields in a stable order and skips blanks', () => {
    expect(buildUtmUrl('https://ex.com/p', { source: 'ig', medium: 'social', campaign: 'Spring Sale', term: '' })).toBe(
      'https://ex.com/p?utm_source=ig&utm_medium=social&utm_campaign=Spring+Sale',
    );
  });

  it('keeps existing query params and replaces existing utm values', () => {
    expect(buildUtmUrl('https://ex.com/?ref=1&utm_source=old', { source: 'new' })).toBe(
      'https://ex.com/?ref=1&utm_source=new',
    );
  });

  it('adds https:// when the scheme is missing', () => {
    expect(buildUtmUrl('ex.com', {})).toBe('https://ex.com/');
  });

  it('returns null for something that is not a URL', () => {
    expect(buildUtmUrl('not a url', {})).toBeNull();
  });
});

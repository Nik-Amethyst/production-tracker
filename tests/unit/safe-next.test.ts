import { describe, expect, it } from 'vitest';
import { safeNext } from '@/lib/safe-next';

describe('safeNext (after sign-in redirect)', () => {
  it('keeps a path on this site, with its query and hash', () => {
    expect(safeNext('/board')).toBe('/board');
    expect(safeNext('/lots?lot=AR-2611-A#used')).toBe('/lots?lot=AR-2611-A#used');
  });

  it.each([
    '//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\r\n/evil.example',
    'https://evil.example', 'javascript:alert(1)', 'board', '',
  ])('sends %j to the dashboard', (raw) => {
    expect(safeNext(raw)).toBe('/');
  });

  it('ignores a repeated parameter and a missing one', () => {
    expect(safeNext(['/a', '/b'])).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });
});

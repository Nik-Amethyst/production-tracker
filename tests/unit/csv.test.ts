import { describe, expect, it } from 'vitest';
import { toCsv } from '@/lib/csv';

describe('toCsv', () => {
  it('joins rows with CRLF and quotes only what needs it', () => {
    expect(toCsv([['a', 'b c'], ['1', '2']])).toBe('a,b c\r\n1,2\r\n');
  });
  it('quotes commas, quotes and line breaks, doubling quotes', () => {
    expect(toCsv([['x,y', 'say "hi"', 'two\nlines']])).toBe('"x,y","say ""hi""","two\nlines"\r\n');
  });
  it('defuses spreadsheet formulas in text', () => {
    expect(toCsv([['=SUM(A1)', '+1', '-x', '@me', '\tx']])).toBe("'=SUM(A1),'+1,'-x,'@me,'\tx\r\n");
  });
  it('writes numbers as numbers, negative ones included, and null as empty', () => {
    expect(toCsv([[1.5, -2, null]])).toBe('1.5,-2,\r\n');
  });
});

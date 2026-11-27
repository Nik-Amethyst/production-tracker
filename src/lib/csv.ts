type Cell = string | number | null;

/**
 * RFC 4180 CSV with CRLF line ends. Text that a spreadsheet would run as a formula (starting with
 * = + - @ or a tab) gets a leading apostrophe, so a lot or case name cannot inject one (OWASP).
 */
export function toCsv(rows: Cell[][]): string {
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function cell(v: Cell): string {
  if (v === null) return '';
  if (typeof v === 'number') return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

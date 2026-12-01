/**
 * How an order's or product's numbers read (ADR-36, ADR-47): a lot number per order, a serial per
 * unit, both, or neither.
 */
type Flags = { hasLot: boolean; hasSerial: boolean };

export function trackingText(p: Flags): string {
  if (p.hasLot && p.hasSerial) return 'Tracked by lot and serial number';
  if (p.hasSerial) return 'Tracked by serial number';
  if (p.hasLot) return 'Tracked by lot number';
  return 'No lot or serial numbers';
}

/** A heading for the numbers: "Serial numbers", "Lot number" or "Lot and serial numbers". */
export function deviceTitle(p: Flags): string {
  if (p.hasLot && p.hasSerial) return 'Lot and serial numbers';
  return p.hasSerial ? 'Serial numbers' : 'Lot number';
}

/** "Lot LOT-… · Serials SN-…, SN-…", or "Serial SN-…", for one line of text. */
export function deviceText(o: { lot: string | null; serials: string[] }): string {
  const parts: string[] = [];
  if (o.lot) parts.push(`Lot ${o.lot}`);
  if (o.serials.length) parts.push(`${o.serials.length === 1 ? 'Serial' : 'Serials'} ${o.serials.join(', ')}`);
  return parts.join(' · ');
}

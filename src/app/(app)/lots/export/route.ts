import { getDb } from '@/shared/db/client';
import { getLotUses } from '@/modules/inventory';
import { getOrderByCode } from '@/modules/production';
import { toCsv } from '@/lib/csv';
import { currentUser } from '@/lib/session';
import { isStaff } from '@/modules/identity';

export const dynamic = 'force-dynamic';

/**
 * Recall list for one lot (ADR-26): every order that used it, as CSV, for quality to work through
 * outside the app. GET /lots/export?lot=<lot>; any signed-in staff user.
 */
export async function GET(req: Request): Promise<Response> {
  // Route handlers do not pass through the (app) layout, so check the session here (ADR-30).
  const user = await currentUser();
  if (!user) return new Response('Sign in to download', { status: 401 });
  // The recall list names every customer's orders: staff only (ADR-38).
  if (!isStaff(user.role)) return new Response('Staff only', { status: 403 });
  const lot = new URL(req.url).searchParams.get('lot')?.trim() ?? '';
  if (!lot) return new Response('lot is required', { status: 400 });
  const db = getDb();
  const now = new Date();
  const rows = getLotUses(db, lot).map((u) => {
    const o = getOrderByCode(db, u.orderCode, now);
    return [u.orderCode, o?.product ?? null, o?.caseRef.trim() || null, o?.status ?? null,
      u.resourceName, lot, u.quantity, u.unit, u.firstAt];
  });
  const csv = toCsv([['Order', 'Product', 'Case', 'Status', 'Material', 'Lot', 'Quantity used', 'Unit', 'First used (UTC)'], ...rows]);
  const file = `lot-${lot.replace(/[^A-Za-z0-9._-]/g, '_')}-orders.csv`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file}"`,
      'Cache-Control': 'no-store',
    },
  });
}

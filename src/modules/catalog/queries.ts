import type { ShelfLife } from './service';
import { asc, eq } from 'drizzle-orm';
import { bomLines, products, sopOperationResources, sopOperations, stations } from './schema';
import { err, ok, type Result } from '@/shared/result';
import type { Db, Tx } from '@/shared/db/client';
import { getResourcesByIds, type ResourceView } from '@/modules/inventory';

export type Station = {
  id: number; code: string; name: string; sortOrder: number;
  /** ADR-34: how the limit is set; `capacity` is the typed number, used only for FIXED. */
  capacityMode: 'MACHINES' | 'LABOUR' | 'FIXED' | 'UNLIMITED'; capacity: number;
  isInspection: boolean; needsApproval: boolean; description: string; active: boolean;
  /** Edit lock (ADR-33). */
  version: number;
};

export function listStations(db: Db | Tx, opts: { includeArchived?: boolean } = {}): Station[] {
  return db.select().from(stations).orderBy(asc(stations.sortOrder), asc(stations.id)).all()
    .filter((s) => opts.includeArchived || s.active);
}

type ProductRow = typeof products.$inferSelect;
export type ProductHeader = {
  id: number; code: string; name: string; description: string; active: boolean; revision: number; updatedAt: string;
  /** Edit lock for the header (ADR-33); the definition has `revision`. */
  version: number;
  /** Part of the definition (ADR-35); null = no expiry date. */
  shelfLife: ShelfLife | null;
  /** Part of the definition (ADR-36, ADR-47): a lot number per order, a serial per unit. */
  hasLot: boolean;
  hasSerial: boolean;
};

export type OperationView = {
  sequence: number; stationId: number; stationCode: string; stationName: string; stationActive: boolean;
  instructions: string;
  resources: { resourceId: number; code: string; name: string; kind: ResourceView['kind']; unit: string; active: boolean; quantityPerUnit: number }[];
};
export type BomLineView = {
  resourceId: number; code: string; name: string; unit: string;
  /** PRODUCT: a component made by another product (ADR-47). */
  kind: ResourceView['kind']; active: boolean; quantityPerUnit: number; operationSeq: number;
};
export type ProductDetail = ProductHeader & {
  operations: OperationView[]; bom: BomLineView[]; orderable: boolean; reason: string | null;
};
export type ProductSummary = ProductHeader & {
  operationCount: number; bomCount: number; orderable: boolean; reason: string | null;
};

type Reader = Db | Tx;

/** Why a product cannot take new orders, or null when it can. */
function notOrderableReason(
  p: ProductRow, stationsOnRoute: { name: string; active: boolean }[], bomCount: number,
): string | null {
  if (!p.active) return 'it is archived';
  if (stationsOnRoute.length === 0) return 'it has no SOP operations';
  if (bomCount === 0) return 'it has no BOM materials';
  const archived = stationsOnRoute.find((s) => !s.active);
  return archived ? `station ${archived.name} is archived` : null;
}

function loadOperations(db: Reader, productId: number): OperationView[] {
  const ops = db.select({ op: sopOperations, st: stations }).from(sopOperations)
    .innerJoin(stations, eq(sopOperations.stationId, stations.id))
    .where(eq(sopOperations.productId, productId)).orderBy(asc(sopOperations.sequence)).all();
  const lines = ops.length
    ? db.select().from(sopOperationResources).orderBy(asc(sopOperationResources.id)).all()
      .filter((l) => ops.some((o) => o.op.id === l.operationId))
    : [];
  const views = new Map(getResourcesByIds(db, lines.map((l) => l.resourceId)).map((r) => [r.id, r]));
  return ops.map(({ op, st }) => ({
    sequence: op.sequence, stationId: st.id, stationCode: st.code, stationName: st.name, stationActive: st.active,
    instructions: op.instructions,
    resources: lines.filter((l) => l.operationId === op.id).map((l) => {
      const r = views.get(l.resourceId)!;
      return { resourceId: r.id, code: r.code, name: r.name, kind: r.kind, unit: r.unit, active: r.active, quantityPerUnit: l.quantityPerUnit };
    }),
  }));
}

function loadBom(db: Reader, productId: number): BomLineView[] {
  const lines = db.select().from(bomLines).where(eq(bomLines.productId, productId))
    .orderBy(asc(bomLines.operationSeq), asc(bomLines.id)).all();
  const views = new Map(getResourcesByIds(db, lines.map((l) => l.resourceId)).map((r) => [r.id, r]));
  return lines.map((l) => {
    const r = views.get(l.resourceId)!;
    return { resourceId: r.id, code: r.code, name: r.name, unit: r.unit, kind: r.kind, active: r.active, quantityPerUnit: l.quantityPerUnit, operationSeq: l.operationSeq };
  });
}

const shelfLifeOf = (p: ProductRow): ShelfLife | null =>
  (p.shelfLifeAmount && p.shelfLifeUnit ? { amount: p.shelfLifeAmount, unit: p.shelfLifeUnit } : null);

const header = (p: ProductRow): ProductHeader => ({
  id: p.id, code: p.code, name: p.name, description: p.description, active: p.active,
  revision: p.revision, updatedAt: p.updatedAt, version: p.version, shelfLife: shelfLifeOf(p), hasLot: p.hasLot, hasSerial: p.hasSerial,
});

/** A product's code by id (numbering finished devices, ADR-36). */
export function getProductCode(db: Reader, id: number): string | null {
  return db.select({ code: products.code }).from(products).where(eq(products.id, id)).get()?.code ?? null;
}

export function getProductByCode(db: Reader, code: string): ProductDetail | null {
  const p = db.select().from(products).where(eq(products.code, code)).get();
  if (!p) return null;
  const operations = loadOperations(db, p.id);
  const bom = loadBom(db, p.id);
  const reason = notOrderableReason(p, operations.map((o) => ({ name: o.stationName, active: o.stationActive })), bom.length);
  return { ...header(p), operations, bom, reason, orderable: reason === null };
}

export function listProducts(db: Reader, opts: { includeArchived?: boolean } = {}): ProductSummary[] {
  const rows = db.select().from(products).all().filter((p) => opts.includeArchived || p.active);
  const ops = db.select({ productId: sopOperations.productId, name: stations.name, active: stations.active })
    .from(sopOperations).innerJoin(stations, eq(sopOperations.stationId, stations.id)).all();
  const bom = db.select({ productId: bomLines.productId }).from(bomLines).all();
  return rows.map((p) => {
    const route = ops.filter((o) => o.productId === p.id);
    const bomCount = bom.filter((b) => b.productId === p.id).length;
    const reason = notOrderableReason(p, route, bomCount);
    return {
      ...header(p), operationCount: route.length, bomCount,
      orderable: reason === null, reason,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export type OrderableProduct = {
  product: { id: number; code: string; name: string; revision: number; shelfLife: ShelfLife | null; hasLot: boolean; hasSerial: boolean };
  operations: { sequence: number; stationId: number; stationCode: string; stationName: string; instructions: string;
    resources: { resourceId: number; quantityPerUnit: number }[] }[];
  bom: { resourceId: number; quantityPerUnit: number; operationSeq: number }[];
};

/** The data a new order copies from its product, or NOT_ORDERABLE with the reason. */
export function orderability(tx: Reader, productId: number): Result<OrderableProduct> {
  const p = tx.select().from(products).where(eq(products.id, productId)).get();
  if (!p) return err('NOT_FOUND', `Product ${productId} not found`);
  const ops = loadOperations(tx, p.id);
  const bom = loadBom(tx, p.id);
  const reason = notOrderableReason(p, ops.map((o) => ({ name: o.stationName, active: o.stationActive })), bom.length);
  if (reason) return err('NOT_ORDERABLE', `${p.name} cannot be ordered: ${reason}`);
  return ok({
    product: { id: p.id, code: p.code, name: p.name, revision: p.revision, shelfLife: shelfLifeOf(p), hasLot: p.hasLot, hasSerial: p.hasSerial },
    operations: ops.map((o) => ({
      sequence: o.sequence, stationId: o.stationId, stationCode: o.stationCode, stationName: o.stationName,
      instructions: o.instructions,
      resources: o.resources.map((r) => ({ resourceId: r.resourceId, quantityPerUnit: r.quantityPerUnit })),
    })),
    bom: bom.map((b) => ({ resourceId: b.resourceId, quantityPerUnit: b.quantityPerUnit, operationSeq: b.operationSeq })),
  });
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { getDb } from '@/shared/db/client';
import { getProductByCode, listStations } from '@/modules/catalog';
import { listResources, type ResourceKind } from '@/modules/inventory';
import { safeDecode } from '@/lib/order-history';
import { requireStaff } from '@/lib/session';
import { can, refusal } from '@/modules/identity';
import { DefinitionEditor, type EditorOption } from '@/components/products/definition-editor';

export const metadata = { title: 'Edit definition' };

export default async function EditDefinitionPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const decoded = safeDecode(code);
  const db = getDb();
  const p = decoded === null ? null : getProductByCode(db, decoded);
  if (!p) notFound();
  const user = await requireStaff();
  if (!can(user.role, 'setup.manage')) {
    return <PageHeader title="Edit definition" description={refusal(user.role, 'setup.manage')} />;
  }

  // Pickers offer active records only; one the product already uses stays visible (marked archived)
  // so the editor can show it, and saving it will say why it is refused.
  const usedStations = new Set(p.operations.map((o) => o.stationId));
  const usedResources = new Set([...p.operations.flatMap((o) => o.resources.map((r) => r.resourceId)), ...p.bom.map((b) => b.resourceId)]);
  const stations: EditorOption[] = listStations(db, { includeArchived: true })
    .filter((s) => s.active || usedStations.has(s.id))
    .map((s) => ({ id: s.id, label: s.active ? s.name : `${s.name} (archived)`, name: s.name }));
  const pick = (kinds: ResourceKind[]): EditorOption[] => listResources(db, { includeArchived: true })
    // A product is never its own component (ADR-47).
    .filter((r) => kinds.includes(r.kind) && (r.active || usedResources.has(r.id)) && r.productId !== p.id)
    .map((r) => ({
      id: r.id, label: `${r.kind === 'PRODUCT' ? 'Component: ' : ''}${r.name}${r.active ? '' : ' (archived)'}`, name: r.name, unit: r.unit,
    }));

  const index = new Map(p.operations.map((o, i) => [o.sequence, i]));
  const href = `/setup/products/${encodeURIComponent(p.code)}`;
  return (
    <>
      <Link href={href} className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />{p.name}
      </Link>
      <PageHeader title="Edit definition" description={p.revision === 0 ? `${p.name} · no definition yet. Add its operations and materials, then save.` : `${p.name} · revision ${p.revision}. Changes apply to new orders only.`} />
      <DefinitionEditor key={p.revision} productId={p.id} code={p.code} revision={p.revision}
        stations={stations} equipment={pick(['MACHINE'])} materials={pick(['MATERIAL', 'PRODUCT'])}
        initial={{
          operations: p.operations.map((o) => ({
            stationId: o.stationId, instructions: o.instructions,
            resources: o.resources.map((r) => ({ resourceId: r.resourceId, quantityPerUnit: r.quantityPerUnit })),
          })),
          bom: p.bom.map((b) => ({ resourceId: b.resourceId, quantityPerUnit: b.quantityPerUnit, operationIndex: index.get(b.operationSeq) ?? -1 })),
          shelfLife: p.shelfLife, hasLot: p.hasLot, hasSerial: p.hasSerial,
        }} />
    </>
  );
}

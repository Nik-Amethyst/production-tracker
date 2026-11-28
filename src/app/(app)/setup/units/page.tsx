import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listConversions, listResources, listUoms } from '@/modules/inventory';
import {
  deleteConversionAction, deleteUomAction, saveConversionAction, saveUomAction, setUomActiveAction,
} from '@/app/(app)/setup/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Units' };

const DIMENSIONS = [
  { value: 'MASS', label: 'Mass' }, { value: 'VOLUME', label: 'Volume' },
  { value: 'COUNT', label: 'Count' }, { value: 'TIME', label: 'Time' },
];
const dimensionLabel = (d: string) => DIMENSIONS.find((x) => x.value === d)?.label ?? d;

export default function UnitsPage() {
  const db = getDb();
  const all = listUoms(db, { includeArchived: true });
  const active = all.filter((u) => u.active);
  const byId = new Map(all.map((u) => [u.id, u]));
  const materials = listResources(db, { kind: 'MATERIAL', includeArchived: true });
  const materialName = new Map(materials.map((m) => [m.id, m.name]));
  const conversions = listConversions(db);

  const unitFields = (u?: (typeof all)[number]): FormField[] => [
    { name: 'code', label: 'Code', type: 'text', value: u?.code, readOnly: !!u, maxLength: 10, hint: u ? '(fixed)' : '(1–10 characters, case kept)', placeholder: 'e.g. pkt' },
    { name: 'name', label: 'Name', type: 'text', value: u?.name, maxLength: 80, placeholder: 'e.g. Packet' },
    { name: 'dimension', label: 'Measures', type: 'select', value: u?.dimension, options: DIMENSIONS },
  ];

  const unitRows: SetupRow[] = all.map((u) => ({
    id: u.id,
    search: `${u.code} ${u.name} ${dimensionLabel(u.dimension)}`.toLowerCase(),
    archived: !u.active,
    cells: [
      <span key="c" className="font-mono text-[0.8125rem]">{u.code}</span>,
      u.name, dimensionLabel(u.dimension),
      u.active ? 'Active' : <Badge key="s" variant="outline" className="text-muted-foreground">Archived</Badge>,
    ],
    actions: (
      <>
        <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit unit ${u.code}`} title={`Edit unit ${u.code}`}
          fields={unitFields(u)} action={saveUomAction} extra={{ id: u.id, version: u.version }} successMessage={`Unit ${u.code} saved`} />
        <ArchiveButton name={`unit ${u.code}`} active={u.active} action={setUomActiveAction.bind(null, u.id)} />
        <DeleteButton name={u.code} noun="unit" action={deleteUomAction.bind(null, u.id)} />
      </>
    ),
  }));

  const unitOptions = active.map((u) => ({ value: String(u.id), label: `${u.code} — ${u.name}` }));
  const conversionFields = (): FormField[] => [
    { name: 'fromUomId', label: 'From', type: 'select', options: unitOptions },
    { name: 'toUomId', label: 'To', type: 'select', options: unitOptions },
    { name: 'factor', label: 'Factor', type: 'number', min: 0, step: 'any', hint: '(multiplier)' },
    {
      name: 'resourceId', label: 'Material', type: 'select', hint: '(optional)', blank: 'Any material',
      options: materials.filter((m) => m.active).map((m) => ({ value: String(m.id), label: m.name })),
    },
  ];

  const conversionRows: SetupRow[] = conversions.map((c) => {
    const from = byId.get(c.fromUomId)?.code ?? '?';
    const to = byId.get(c.toUomId)?.code ?? '?';
    const material = c.resourceId === null ? null : materialName.get(c.resourceId) ?? '?';
    const label = `${from} → ${to}`;
    return {
      id: c.id,
      search: `${from} ${to} ${material ?? 'any material'}`.toLowerCase(),
      archived: false,
      cells: [
        <span key="f" className="font-mono text-[0.8125rem]">{from}</span>,
        <span key="t" className="font-mono text-[0.8125rem]">{to}</span>,
        c.factor,
        material ?? <span key="m" className="text-muted-foreground">Any material</span>,
      ],
      actions: (
        <>
          <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit conversion ${label}`} title={`Edit ${label}`}
            description={material ? `Only for ${material}.` : 'Applies to every material.'}
            fields={[{ name: 'factor', label: `Factor (1 ${from} = ? ${to})`, type: 'number', min: 0, step: 'any', value: String(c.factor) }]}
            action={saveConversionAction} extra={{ id: c.id, version: c.version }} successMessage="Conversion saved" />
          <DeleteButton name={`conversion ${label}`} noun="conversion" action={deleteConversionAction.bind(null, c.id)} />
        </>
      ),
    };
  });

  return (
    <>
      <PageHeader title="Units" description="Units of measure, and the conversions receipts use to turn a supplier's unit into a material's stock unit." />
      <div className="grid gap-10">
        <section aria-labelledby="units-h" className="grid gap-3">
          <h2 id="units-h" className="text-base font-semibold">Units</h2>
          <SetupTable label="Units" minWidth="min-w-[40rem]"
            columns={[{ header: 'Code' }, { header: 'Name' }, { header: 'Measures' }, { header: 'Status' }]}
            rows={unitRows}
            action={<EntityDialog primary triggerLabel="New unit" title="New unit" submitLabel="Create"
              fields={unitFields()} action={saveUomAction} />} />
        </section>
        <section aria-labelledby="conv-h" className="grid gap-3">
          <h2 id="conv-h" className="text-base font-semibold">Conversions</h2>
          <p className="-mt-1 max-w-[70ch] text-muted-foreground">
            Works in both directions. A conversion for one material wins over a general one.
          </p>
          <SetupTable label="Conversions" minWidth="min-w-[40rem]"
            columns={[{ header: 'From' }, { header: 'To' }, { header: 'Factor', align: 'right' }, { header: 'Material' }]}
            rows={conversionRows} archivable={false} empty="No conversions yet."
            action={<EntityDialog primary triggerLabel="New conversion" title="New conversion" submitLabel="Create"
              fields={conversionFields()} action={saveConversionAction} />} />
        </section>
      </div>
    </>
  );
}

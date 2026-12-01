import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listResources, listUoms, type ResourceView } from '@/modules/inventory';
import {
  deleteResourceAction, saveResourceAction, setResourceActiveAction,
} from '@/app/(app)/setup/actions';
import { formatQty } from '@/shared/format';
import { EntityDialog, type FormField } from './entity-dialog';
import { ArchiveButton, DeleteButton } from './row-actions';
import { SetupTable, type SetupColumn, type SetupRow } from './setup-table';

const COPY = {
  MATERIAL: { title: 'Materials', noun: 'material', one: 'material', description: 'What the steps consume from stock. Each has a unit and an optional minimum level.' },
  MACHINE: { title: 'Machines', noun: 'machine', one: 'machine', description: 'Equipment the steps book time on.' },
  PRODUCT: { title: 'Products in stock', noun: 'product', one: 'product', description: 'Products kept in stock as components of other products.' },
} as const;

/** The Materials setup page; the Machines page shows the same table as its machine types (ADR-34). */
export function ResourceSetupPage({ kind }: { kind: ResourceView['kind'] }) {
  const copy = COPY[kind];
  return (
    <>
      <PageHeader title={copy.title} description={copy.description} />
      <ResourceTable kind={kind} />
    </>
  );
}

/** The table of one resource kind with its create/edit/archive/delete actions. */
export function ResourceTable({ kind, label, one }: { kind: ResourceView['kind']; label?: string; one?: string }) {
  const db = getDb();
  const copy = { ...COPY[kind], ...(label ? { title: label } : {}), ...(one ? { one, noun: one } : {}) };
  const isMaterial = kind === 'MATERIAL';
  const items = listResources(db, { kind, includeArchived: true });
  const uoms = listUoms(db);

  const fields = (r?: ResourceView): FormField[] => {
    const options = uoms.map((u) => ({ value: String(u.id), label: `${u.code} — ${u.name}` }));
    if (r && !uoms.some((u) => u.id === r.uomId)) options.push({ value: String(r.uomId), label: `${r.unit} (archived)` });
    const list: FormField[] = [
      { name: 'code', label: 'Code', type: 'text', value: r?.code, readOnly: !!r, maxLength: 20, placeholder: 'e.g. COCR', hint: r ? '(fixed)' : '(A–Z, 0–9, -)' },
      { name: 'name', label: 'Name', type: 'text', value: r?.name, maxLength: 80 },
      { name: 'uomId', label: 'Unit', type: 'select', value: r ? String(r.uomId) : undefined, options },
    ];
    if (isMaterial) {
      list.push({ name: 'lowStockThreshold', label: 'Low-stock threshold', type: 'number', min: 0, step: 'any', hint: '(optional)', value: r?.lowStockThreshold === null || r === undefined ? '' : String(r.lowStockThreshold) });
      list.push({ name: 'hasExpiry', label: 'Has expiry date', type: 'checkbox', value: r?.hasExpiry ?? false, hint: '(each lot received gets one; earliest is used first)' });
      list.push({ name: 'hasLot', label: 'Has lot number', type: 'checkbox', value: r?.hasLot ?? true, hint: '(every receipt line needs one; on with an expiry date)' });
      list.push({ name: 'hasSerial', label: 'Has serial number', type: 'checkbox', value: r?.hasSerial ?? false, hint: '(one per piece received; counted items only)' });
    }
    list.push({ name: 'description', label: 'Description', type: 'textarea', value: r?.description, hint: '(optional)', maxLength: 500 });
    return list;
  };

  const columns: SetupColumn[] = [
    { header: 'Name' }, { header: 'Code' }, { header: 'Unit' },
    ...(isMaterial ? [{ header: 'Low-stock threshold', align: 'right' as const }, { header: 'Expiry' }, { header: 'Numbers' }] : []),
    { header: 'Status' },
  ];
  const rows: SetupRow[] = items.map((r) => ({
    id: r.id,
    search: `${r.name} ${r.code}`.toLowerCase(),
    archived: !r.active,
    cells: [
      r.name,
      <span key="c" className="font-mono text-[0.8125rem]">{r.code}</span>,
      r.unit,
      ...(isMaterial ? [
        r.lowStockThreshold === null ? '–' : formatQty(r.lowStockThreshold, r.unit),
        r.hasExpiry ? 'Has expiry date' : <span key="e" className="text-muted-foreground">–</span>,
        [r.hasLot && 'Lot', r.hasSerial && 'Serial'].filter(Boolean).join(' + ') || <span key="n" className="text-muted-foreground">–</span>,
      ] : []),
      r.active ? 'Active' : <Badge key="s" variant="outline" className="text-muted-foreground">Archived</Badge>,
    ],
    actions: (
      <>
        <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${r.name}`} title={`Edit ${r.name}`}
          fields={fields(r)} action={saveResourceAction} extra={{ id: r.id, version: r.version }} successMessage={`${r.name} saved`} />
        <ArchiveButton name={r.name} active={r.active} action={setResourceActiveAction.bind(null, r.id)} />
        <DeleteButton name={r.name} noun={copy.noun} action={deleteResourceAction.bind(null, r.id)} />
      </>
    ),
  }));

  return (
    <>
      <SetupTable label={copy.title} columns={columns} rows={rows} empty={`No ${copy.title.toLowerCase()} yet.`}
        action={
          <EntityDialog primary triggerLabel={`New ${copy.one}`} title={`New ${copy.one}`} submitLabel="Create"
            fields={fields()} action={saveResourceAction} extra={{ kind }} />
        } />
    </>
  );
}

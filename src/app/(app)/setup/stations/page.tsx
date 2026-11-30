import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { getProductByCode, listMachines, listProducts, listStations, type MachineView, type Station } from '@/modules/catalog';
import { capacityOf } from '@/modules/production';
import { qualifiedLabour } from '@/modules/workforce';
import {
  deleteStationAction, moveStationAction, saveStationAction, setStationActiveAction,
} from '@/app/(app)/setup/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton, MoveButtons } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Stations' };

const RULES = [
  { title: 'Creating an order', text: 'Every product uses BOM materials. If the order would be short, you are asked first; if you create it anyway, it shows Material out of stock until stock covers it.' },
  { title: 'Starting an order', text: 'Starting a step reserves the materials it needs. It is blocked when stock is short or the step is already at capacity (R2, R3). Capacity is the station\'s machines, the people who may work there, a number you type, or no limit. You choose who does the step and, when it books machine hours, which machine; each person and each machine does one step at a time.' },
  { title: 'Completing a step', text: 'Completing records what was actually used. That may go above the plan, but only by what is still free (R4).' },
  { title: 'Routes', text: 'Each order copies its product\'s operations and recipe when it is created, so later product edits do not change orders already on the line.' },
  { title: 'Failed inspection', text: 'An order that fails inspection goes back to an earlier operation on its own route and uses resources again when it restarts (R6).' },
  { title: 'Cancelling', text: 'Cancelling releases anything reserved, but material already consumed stays consumed (R7).' },
];

const MODE_TEXT = { MACHINES: 'Number of machines', LABOUR: 'Number of labour', FIXED: 'Input', UNLIMITED: 'No limit' } as const;

/**
 * Station dialog (ADR-34): how capacity is set, the number only for "Input", and one checkbox per
 * machine ("Use CNC-01 at this station"), listing machines here first, then unassigned, then others.
 */
function fields(machines: MachineView[], people: number, s?: Station): FormField[] {
  const here = (m: MachineView) => s !== undefined && m.stationId === s.id;
  const rank = (m: MachineView) => (here(m) ? 0 : m.stationId === null ? 1 : 2);
  const shown = machines.filter((m) => m.active || here(m)).sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
  const count = machines.filter((m) => m.active && here(m)).length;
  return [
    { name: 'code', label: 'Code', type: 'text', value: s?.code, readOnly: !!s, maxLength: 20, hint: s ? '(fixed)' : '(A–Z, 0–9, -)', placeholder: 'e.g. POLISH' },
    { name: 'name', label: 'Name', type: 'text', value: s?.name, maxLength: 80 },
    {
      name: 'capacityMode', label: 'Capacity', type: 'select', value: s?.capacityMode ?? 'FIXED', hint: '(orders in progress at a time)',
      options: [
        { value: 'MACHINES', label: `${MODE_TEXT.MACHINES} (${count} now)` },
        { value: 'LABOUR', label: `${MODE_TEXT.LABOUR} (${people} now)` },
        { value: 'FIXED', label: MODE_TEXT.FIXED },
        { value: 'UNLIMITED', label: MODE_TEXT.UNLIMITED },
      ],
    },
    {
      name: 'capacity', label: 'Orders at a time', type: 'number', min: 1, max: 20, step: 1, hint: '(1–20)',
      value: String(s?.capacity ?? 1), showWhen: { field: 'capacityMode', value: 'FIXED' },
    },
    { name: 'isInspection', label: 'Inspection station', type: 'checkbox', value: s?.isInspection ?? false, hint: '(orders can fail here)' },
    { name: 'needsApproval', label: 'Customer approves after this step', type: 'checkbox', value: s?.needsApproval ?? false, hint: '(the order waits for their approval)' },
    ...shown.map((m, i): FormField => ({
      name: `machine:${m.id}`, label: `Use ${m.code} at this station`, type: 'checkbox', value: here(m),
      hint: `(${m.name}${here(m) ? '' : m.stationName ? `, now at ${m.stationName}` : ', no station'}${m.active ? '' : ', archived'})`,
      ...(i === 0 ? { group: 'Machines' } : {}),
    })),
    { name: 'description', label: 'Description', type: 'textarea', value: s?.description, hint: '(optional)', maxLength: 500 },
  ];
}

function capacityText(mode: Station['capacityMode'], capacity: number | null): string {
  if (mode === 'UNLIMITED') return 'No limit';
  if (mode === 'FIXED') return String(capacity);
  return `${capacity} (${mode === 'MACHINES' ? 'machines' : 'labour'})`;
}

export default function StationsPage() {
  const db = getDb();
  const stations = listStations(db, { includeArchived: true });
  const machines = listMachines(db, { includeArchived: true });
  // Which products route through each station (and at which operation of their SOP).
  const routes = listProducts(db, { includeArchived: true })
    .map((p) => getProductByCode(db, p.code)!)
    .flatMap((p) => p.operations.map((o) => ({ stationId: o.stationId, product: p.name, sequence: o.sequence, active: p.active })));

  const rows: SetupRow[] = stations.map((s, i) => {
    const here = routes.filter((r) => r.stationId === s.id);
    return {
      id: s.id,
      search: `${s.name} ${s.code}`.toLowerCase(),
      archived: !s.active,
      cells: [
        <span key="n">
          {s.name}
          {s.isInspection && <Badge variant="outline" className="ml-2">Inspection</Badge>}
          {s.needsApproval && <Badge variant="outline" className="ml-2">Customer approves</Badge>}
          <span className="block font-mono text-[0.8125rem] text-muted-foreground">{s.code}</span>
        </span>,
        capacityText(s.capacityMode, capacityOf(db, s)),
        machines.filter((m) => m.stationId === s.id && m.active).map((m) => m.code).join(', ') || <span key="m" className="text-muted-foreground">None</span>,
        here.length > 0
          ? <span key="p" className="block max-w-[28rem] whitespace-normal">
            {here.map((r, j) => (
              <span key={`${r.product}-${r.sequence}`}>
                {j > 0 && ', '}{r.product}
                <span className="text-muted-foreground"> (op {r.sequence}{r.active ? '' : ', archived'})</span>
              </span>
            ))}
          </span>
          : <span key="p" className="text-muted-foreground">No product routes through here</span>,
        s.active ? 'Active' : <Badge key="s" variant="outline" className="text-muted-foreground">Archived</Badge>,
      ],
      actions: (
        <>
          <MoveButtons name={s.name} action={moveStationAction.bind(null, s.id)} first={i === 0} last={i === stations.length - 1} />
          <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${s.name}`} title={`Edit ${s.name}`}
            fields={fields(machines, qualifiedLabour(db, s.id).length, s)} action={saveStationAction} extra={{ id: s.id, version: s.version }} successMessage={`${s.name} saved`} />
          <ArchiveButton name={s.name} active={s.active} action={setStationActiveAction.bind(null, s.id)} />
          <DeleteButton name={s.name} noun="station" action={deleteStationAction.bind(null, s.id)} />
        </>
      ),
    };
  });

  return (
    <>
      <PageHeader title="Stations" description="The stations on the line, in board order, with their capacity and the products that route through them." />
      <div className="grid grid-cols-1 gap-8">
        <SetupTable label="Stations" minWidth="min-w-[64rem]"
          columns={[{ header: 'Station' }, { header: 'Capacity', align: 'right' }, { header: 'Machines' }, { header: 'Products' }, { header: 'Status' }]}
          rows={rows}
          action={<EntityDialog primary triggerLabel="New station" title="New station" submitLabel="Create"
            fields={fields(machines, 0)} action={saveStationAction} />} />

        <section aria-labelledby="rules-h" className="rounded-lg border border-border bg-card p-4">
          <h2 id="rules-h" className="text-base font-semibold">How the rules work</h2>
          <dl className="mt-3 grid gap-3 md:grid-cols-2">
            {RULES.map((r) => (
              <div key={r.title}>
                <dt className="font-medium">{r.title}</dt>
                <dd className="text-muted-foreground">{r.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </>
  );
}

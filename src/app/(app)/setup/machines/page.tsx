import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listMachines, listStations, type MachineView, type Station } from '@/modules/catalog';
import { listResources, type ResourceView } from '@/modules/inventory';
import { getMachineOptions } from '@/modules/production';
import { deleteMachineAction, saveMachineAction, setMachineActiveAction } from '@/app/(app)/setup/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { ResourceTable } from '@/components/setup/resource-setup';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Machines' };

const archived = <Badge variant="outline" className="text-muted-foreground">Archived</Badge>;

/** Machine dialog (ADR-34): its ID, name, type and station; "No station" parks it. */
function machineFields(types: ResourceView[], stations: Station[], m?: MachineView): FormField[] {
  const typeOptions = types.filter((t) => t.active || t.id === m?.typeId)
    .map((t) => ({ value: String(t.id), label: t.active ? t.name : `${t.name} (archived)` }));
  const stationOptions = stations.filter((s) => s.active || s.id === m?.stationId)
    .map((s) => ({ value: String(s.id), label: s.active ? s.name : `${s.name} (archived)` }));
  return [
    { name: 'code', label: 'Machine ID', type: 'text', value: m?.code, readOnly: !!m, maxLength: 20, hint: m ? '(fixed)' : '(A–Z, 0–9, -)', placeholder: 'e.g. CNC-04' },
    { name: 'name', label: 'Name', type: 'text', value: m?.name, maxLength: 80, placeholder: 'e.g. 5-axis mill' },
    { name: 'typeId', label: 'Type', type: 'select', value: m ? String(m.typeId) : undefined, options: typeOptions, hint: '(what product steps book hours on)' },
    { name: 'stationId', label: 'Station', type: 'select', value: m?.stationId == null ? '' : String(m.stationId), options: stationOptions, blank: 'No station' },
  ];
}

export default function MachinesPage() {
  const db = getDb();
  const machines = listMachines(db, { includeArchived: true });
  const types = listResources(db, { kind: 'MACHINE', includeArchived: true });
  const stations = listStations(db, { includeArchived: true });
  const busy = new Map(getMachineOptions(db).map((o) => [o.id, o.busyOn]));

  const rows: SetupRow[] = machines.map((m) => {
    const on = busy.get(m.id) ?? null;
    return {
      id: m.id,
      search: `${m.code} ${m.name} ${m.typeName} ${m.stationName ?? ''}`.toLowerCase(),
      archived: !m.active,
      cells: [
        <span key="c" className="font-mono text-[0.8125rem]">{m.code}</span>,
        m.name,
        m.typeName,
        m.stationName ?? <span key="s" className="text-muted-foreground">No station</span>,
        !m.active ? archived : on ? <span key="n">Running <span className="tabular-nums">{on}</span></span> : m.stationId === null ? 'Not in use' : 'Free',
      ],
      actions: (
        <>
          <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${m.code}`} title={`Edit ${m.code}`}
            fields={machineFields(types, stations, m)} action={saveMachineAction} extra={{ id: m.id, version: m.version }} successMessage={`${m.code} saved`} />
          <ArchiveButton name={m.code} active={m.active} action={setMachineActiveAction.bind(null, m.id)} />
          <DeleteButton name={m.code} noun="machine" action={deleteMachineAction.bind(null, m.id)}
            description={`This permanently deletes ${m.code}. It only works if it never ran a step; otherwise archive it instead.`} />
        </>
      ),
    };
  });

  return (
    <>
      <PageHeader title="Machines"
        description="The machines on the line, each at one station, and the machine types product steps book hours on. Starting a step asks which free machine runs it." />
      <div className="grid grid-cols-1 gap-8">
        <section aria-labelledby="machines-h" className="grid gap-3">
          <h2 id="machines-h" className="text-base font-semibold">Machines</h2>
          <SetupTable label="Machines" minWidth="min-w-[52rem]"
            columns={[{ header: 'Machine ID' }, { header: 'Name' }, { header: 'Type' }, { header: 'Station' }, { header: 'Now' }]}
            rows={rows} empty="No machines yet. Add a machine type first, then the machines of that type."
            action={<EntityDialog primary triggerLabel="New machine" title="New machine" submitLabel="Create"
              fields={machineFields(types, stations)} action={saveMachineAction} />} />
        </section>
        <section aria-labelledby="types-h" className="grid gap-3">
          <h2 id="types-h" className="text-base font-semibold">Machine types</h2>
          <ResourceTable kind="MACHINE" label="Machine types" one="machine type" />
        </section>
      </div>
    </>
  );
}

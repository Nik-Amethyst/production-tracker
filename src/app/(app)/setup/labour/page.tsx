import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listStations, type Station } from '@/modules/catalog';
import { getLabourOptions } from '@/modules/production';
import { listLabour, listRoles, type LabourView, type RoleView } from '@/modules/workforce';
import {
  deleteLabourerAction, deleteRoleAction, saveLabourerAction, saveRoleAction, setLabourerActiveAction, setRoleActiveAction,
} from '@/app/(app)/setup/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Labour' };

const archived = <Badge variant="outline" className="text-muted-foreground">Archived</Badge>;

/** One checkbox per station; archived stations only while the role still works there. */
function roleFields(stations: Station[], r?: RoleView): FormField[] {
  return [
    { name: 'code', label: 'Code', type: 'text', value: r?.code, readOnly: !!r, maxLength: 20, hint: r ? '(fixed)' : '(A–Z, 0–9, -)', placeholder: 'e.g. WELD' },
    { name: 'name', label: 'Name', type: 'text', value: r?.name, maxLength: 80 },
    ...stations.filter((s) => s.active || r?.stationIds.includes(s.id)).map((s): FormField => ({
      name: `station:${s.id}`, label: `Works at ${s.name}`, type: 'checkbox', value: r?.stationIds.includes(s.id) ?? false,
      ...(s.active ? {} : { hint: '(archived)' }),
    })),
    { name: 'description', label: 'Description', type: 'textarea', value: r?.description, hint: '(optional)', maxLength: 500 },
  ];
}

function personFields(roles: RoleView[], p?: LabourView): FormField[] {
  const options = roles.filter((r) => r.active || r.id === p?.roleId)
    .map((r) => ({ value: String(r.id), label: r.active ? r.name : `${r.name} (archived)` }));
  return [
    { name: 'name', label: 'Name', type: 'text', value: p?.name, maxLength: 80 },
    { name: 'roleId', label: 'Role', type: 'select', value: p ? String(p.roleId) : undefined, options },
  ];
}

export default function LabourPage() {
  const db = getDb();
  const stations = listStations(db, { includeArchived: true });
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  const roles = listRoles(db, { includeArchived: true });
  const people = listLabour(db, { includeArchived: true });
  const busy = new Map(getLabourOptions(db).map((o) => [o.id, o.busyOn]));
  const workingAt = (ids: number[]) => (ids.length
    ? <span className="block max-w-[26rem] whitespace-normal">{ids.map((id) => stationName.get(id)).join(', ')}</span>
    : <span className="text-muted-foreground">No station yet</span>);

  const roleRows: SetupRow[] = roles.map((r) => ({
    id: r.id,
    search: `${r.name} ${r.code}`.toLowerCase(),
    archived: !r.active,
    cells: [
      <span key="n">{r.name}<span className="block font-mono text-[0.8125rem] text-muted-foreground">{r.code}</span></span>,
      workingAt(r.stationIds),
      r.people,
      r.active ? 'Active' : archived,
    ],
    actions: (
      <>
        <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${r.name}`} title={`Edit ${r.name}`}
          fields={roleFields(stations, r)} action={saveRoleAction} extra={{ id: r.id, version: r.version }} successMessage={`${r.name} saved`} />
        <ArchiveButton name={r.name} active={r.active} action={setRoleActiveAction.bind(null, r.id)} />
        <DeleteButton name={r.name} noun="role" action={deleteRoleAction.bind(null, r.id)}
          description={`This permanently deletes the ${r.name} role. It only works while nobody has it; otherwise archive it instead.`} />
      </>
    ),
  }));

  const personRows: SetupRow[] = people.map((p) => {
    const on = busy.get(p.id) ?? null;
    return {
      id: p.id,
      search: `${p.name} ${p.roleName}`.toLowerCase(),
      archived: !p.active,
      cells: [
        p.name,
        <span key="r">{p.roleName}{!p.roleActive && <span className="text-muted-foreground"> (archived)</span>}</span>,
        !p.active ? archived : on ? <span key="s">On <span className="tabular-nums">{on}</span></span> : 'Free',
      ],
      actions: (
        <>
          <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${p.name}`} title={`Edit ${p.name}`}
            fields={personFields(roles, p)} action={saveLabourerAction} extra={{ id: p.id, version: p.version }} successMessage={`${p.name} saved`} />
          <ArchiveButton name={p.name} active={p.active} action={setLabourerActiveAction.bind(null, p.id)} />
          <DeleteButton name={p.name} noun="person" action={deleteLabourerAction.bind(null, p.id)}
            description={`This permanently removes ${p.name}. It only works if they never worked on an order; otherwise archive them instead.`} />
        </>
      ),
    };
  });

  return (
    <>
      <PageHeader title="Labour"
        description="The people who do the work, their roles, and the stations each role may work at. Starting a step asks which free person does it." />
      <div className="grid grid-cols-1 gap-8">
        <section aria-labelledby="people-h" className="grid gap-3">
          <h2 id="people-h" className="text-base font-semibold">People</h2>
          <SetupTable label="People" minWidth="min-w-[40rem]"
            columns={[{ header: 'Name' }, { header: 'Role' }, { header: 'Now' }]} rows={personRows}
            empty="Nobody yet. Add a role first, then the people who have it."
            action={<EntityDialog primary triggerLabel="New person" title="New person" submitLabel="Add"
              fields={personFields(roles)} action={saveLabourerAction} />} />
        </section>
        <section aria-labelledby="roles-h" className="grid gap-3">
          <h2 id="roles-h" className="text-base font-semibold">Roles</h2>
          <SetupTable label="Roles" minWidth="min-w-[48rem]"
            columns={[{ header: 'Role' }, { header: 'Works at' }, { header: 'People', align: 'right' }, { header: 'Status' }]}
            rows={roleRows}
            action={<EntityDialog primary triggerLabel="New role" title="New role" submitLabel="Create"
              fields={roleFields(stations)} action={saveRoleAction} />} />
        </section>
      </div>
    </>
  );
}

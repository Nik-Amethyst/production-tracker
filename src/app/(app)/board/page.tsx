import { PageHeader } from '@/components/page-header';
import { OrderCardView } from '@/components/order-card';
import { getDb } from '@/shared/db/client';
import {
  getBoard, getLabourOptions, getMachineOptions, type BoardColumn, type LabourOption, type MachineOption, type OrderCard,
} from '@/modules/production';
import { getFreeLots, listResources } from '@/modules/inventory';
import type { ResourceRef } from '@/components/complete-dialog';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Production board' };

export default function BoardPage() {
  const db = getDb();
  // getBoard already orders each column with compareForColumn (urgent, due date, code).
  const columns = getBoard(db, new Date());
  // Send the client only names, units and free lots; each card's recipe and rework targets come from its own route.
  const lots = getFreeLots(db);
  const resources: ResourceRef[] = listResources(db, { includeArchived: true })
    .map(({ id, name, unit, kind }) => ({ id, name, unit, kind, lots: lots.get(id) }));
  const labour = getLabourOptions(db);
  const machines = getMachineOptions(db);

  return (
    <>
      <PageHeader
        title="Production board"
        description="Every active order at its current step. Urgent orders and the earliest due dates sit at the top of each column."
      />
      {/* Columns share the width with a 13.5rem floor: 5 fit at 1440px, 8 at 1920px; past that the board scrolls sideways. */}
      <div data-wide className="relative -mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(13.5rem, 1fr))` }}>
          {columns.map((col) => <Column key={col.step.id} col={col} resources={resources} labour={labour} machines={machines} />)}
        </div>
      </div>
    </>
  );
}

function Column({ col, resources, labour, machines }: { col: BoardColumn; resources: ResourceRef[]; labour: LabourOption[]; machines: MachineOption[] }) {
  const { step } = col;
  const headingId = `col-${step.code}`;
  const busy = col.inProgress.length;
  return (
    <section aria-labelledby={headingId} className={cn('flex flex-col gap-3 rounded-lg bg-muted/60 p-2.5', col.archived && 'border border-dashed border-border')}>
      <header className="grid gap-1.5 px-0.5 pt-0.5">
        {col.archived && (
          <Badge variant="outline" className="w-fit text-muted-foreground" data-testid="archived-station">Archived</Badge>
        )}
        <h2 id={headingId} className="flex items-baseline justify-between gap-2 font-semibold leading-tight">
          <span>{step.name}</span>{' '}
          <span className={cn('text-[0.8125rem] font-medium tabular-nums', col.atCapacity ? 'text-foreground' : 'text-muted-foreground')}>
            {step.capacity === null ? `${busy} · no limit` : `${busy}/${step.capacity}`}
          </span>
        </h2>
        {/* Station pips: one per slot, filled when in use — the brand mark's stations, per step. */}
        <div aria-hidden className="flex gap-1">
          {Array.from({ length: step.capacity ?? busy }, (_, i) => (
            <span key={i} className={cn('h-1 flex-1 rounded-full', i < busy ? 'bg-foreground/70' : 'bg-foreground/12')} />
          ))}
        </div>
      </header>
      <Section label="In progress" orders={col.inProgress} col={col} resources={resources} labour={labour} machines={machines} />
      <Section label="Waiting" orders={col.waiting} col={col} resources={resources} labour={labour} machines={machines} />
      {col.approval.length > 0 && (
        <Section label="Awaiting approval" orders={col.approval} col={col} resources={resources} labour={labour} machines={machines} />
      )}
    </section>
  );
}

function Section({
  label, orders, col, resources, labour, machines,
}: {
  label: 'In progress' | 'Waiting' | 'Awaiting approval'; orders: OrderCard[]; col: BoardColumn; resources: ResourceRef[];
  labour: LabourOption[]; machines: MachineOption[];
}) {
  return (
    <div className="grid gap-2">
      <h3 className="flex items-baseline justify-between px-0.5 text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="tabular-nums">{orders.length}</span>
      </h3>
      {orders.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
          None
        </p>
      ) : (
        <ul aria-label={label} className="grid gap-2">
          {orders.map((o) => {
            const recipeIds = new Set(o.operation?.recipe.map((r) => r.resourceId));
            return (
              <li key={o.id}>
                <OrderCardView order={o} resources={resources.filter((r) => recipeIds.has(r.id))} labour={labour} machines={machines}
                  atCapacity={col.atCapacity} inProgressCount={col.inProgress.length} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

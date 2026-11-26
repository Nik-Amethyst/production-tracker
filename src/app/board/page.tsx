import { PageHeader } from '@/components/page-header';
import { OrderCardView } from '@/components/order-card';
import { getDb } from '@/shared/db/client';
import { getBoard, getWorkflow, type BoardColumn, type OrderCard, type StepDef } from '@/modules/production';
import { listResources, type ResourceView } from '@/modules/inventory';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Production board' };

type StepRef = Pick<StepDef, 'id' | 'name' | 'sequence'>;
type ResourceRef = Pick<ResourceView, 'id' | 'name' | 'unit'>;

export default function BoardPage() {
  const db = getDb();
  // getBoard already orders each column with compareForColumn (urgent, due date, code).
  const columns = getBoard(db, new Date());
  const workflow = getWorkflow(db);
  const allResources = listResources(db);

  // Send the client only what the cards need: step refs, and names/units of recipe resources.
  const steps: StepRef[] = workflow.map(({ id, name, sequence }) => ({ id, name, sequence }));
  const resources: ResourceRef[] = allResources.map(({ id, name, unit }) => ({ id, name, unit }));

  return (
    <>
      <PageHeader
        title="Production board"
        description="Every active order at its current step. Urgent orders and the earliest due dates sit at the top of each column."
      />
      {/* Columns share the width with a 13.5rem floor: 5 fit at 1440px, all 7 at 1920px; past that the board scrolls sideways. */}
      <div data-wide className="relative -mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(13.5rem, 1fr))` }}>
          {columns.map((col) => {
            const def = workflow.find((s) => s.id === col.step.id)!;
            const recipeIds = new Set(def.recipe.map((r) => r.resourceId));
            const step: StepDef = {
              id: def.id, code: def.code, name: def.name, sequence: def.sequence, capacity: def.capacity,
              isInspection: def.isInspection, recipe: def.recipe,
            };
            return (
              <Column key={col.step.id} col={col} step={step} steps={steps}
                resources={resources.filter((r) => recipeIds.has(r.id))} />
            );
          })}
        </div>
      </div>
    </>
  );
}

function Column({
  col, step, steps, resources,
}: { col: BoardColumn; step: StepDef; steps: StepRef[]; resources: ResourceRef[] }) {
  const headingId = `col-${step.code}`;
  const busy = col.inProgress.length;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg bg-muted/60 p-2.5">
      <header className="grid gap-1.5 px-0.5 pt-0.5">
        <h2 id={headingId} className="flex items-baseline justify-between gap-2 font-semibold leading-tight">
          <span>{step.name}</span>{' '}
          <span className={cn('text-[0.8125rem] font-medium tabular-nums', col.atCapacity ? 'text-foreground' : 'text-muted-foreground')}>
            {busy}/{step.capacity}
          </span>
        </h2>
        {/* Station pips: one per slot, filled when in use — the brand mark's stations, per step. */}
        <div aria-hidden className="flex gap-1">
          {Array.from({ length: step.capacity }, (_, i) => (
            <span key={i} className={cn('h-1 flex-1 rounded-full', i < busy ? 'bg-foreground/70' : 'bg-foreground/12')} />
          ))}
        </div>
      </header>
      <Section label="In progress" orders={col.inProgress} col={col} step={step} steps={steps} resources={resources} />
      <Section label="Waiting" orders={col.waiting} col={col} step={step} steps={steps} resources={resources} />
    </section>
  );
}

function Section({
  label, orders, col, step, steps, resources,
}: {
  label: 'In progress' | 'Waiting'; orders: OrderCard[]; col: BoardColumn; step: StepDef;
  steps: StepRef[]; resources: ResourceRef[];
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
          {orders.map((o) => (
            <li key={o.id}>
              <OrderCardView order={o} step={step} steps={steps} resources={resources}
                atCapacity={col.atCapacity} inProgressCount={col.inProgress.length} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

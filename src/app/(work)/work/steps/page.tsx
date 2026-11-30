import Link from 'next/link';
import { getDb } from '@/shared/db/client';
import {
  getBoard, getLabourOptions, getMachineOptions, type BoardColumn, type LabourOption, type MachineOption, type OrderCard,
} from '@/modules/production';
import { getFreeLots, listResources } from '@/modules/inventory';
import { OrderCardView } from '@/components/order-card';
import type { ResourceRef } from '@/components/complete-dialog';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Steps' };

/**
 * The orders at each step, with Start and Complete on each card: the brief's "view the orders in
 * progress at each step" and "advance them through the steps". `?step=CODE` shows one station,
 * for someone who works at it all day.
 */
export default async function WorkStepsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { step } = await searchParams;
  const db = getDb();
  const columns = getBoard(db, new Date());
  const chosen = typeof step === 'string' ? columns.find((c) => c.step.code === step) : undefined;
  const shown = chosen ? [chosen] : columns;

  const lots = getFreeLots(db);
  const resources: ResourceRef[] = listResources(db, { includeArchived: true })
    .map(({ id, name, unit, kind }) => ({ id, name, unit, kind, lots: lots.get(id) }));
  const labour = getLabourOptions(db);
  const machines = getMachineOptions(db);

  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{chosen ? chosen.step.name : 'Steps'}</h1>

      {/* Station picker: scrolls sideways on a phone rather than wrapping into a wall of chips. */}
      <nav aria-label="Choose a step" className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        <ul className="flex gap-1.5 pb-1">
          <Chip href="/work/steps" current={!chosen}>All steps</Chip>
          {columns.map((c) => (
            <Chip key={c.step.id} href={`/work/steps?step=${encodeURIComponent(c.step.code)}`} current={chosen?.step.id === c.step.id}>
              {c.step.name} <span className="tabular-nums opacity-70">{c.inProgress.length + c.waiting.length + c.approval.length}</span>
            </Chip>
          ))}
        </ul>
      </nav>

      {shown.map((c) => <StepSection key={c.step.id} col={c} resources={resources} labour={labour} machines={machines} />)}
    </div>
  );
}

function Chip({ href, current, children }: { href: string; current: boolean; children: React.ReactNode }) {
  return (
    <li className="shrink-0">
      <Link href={href} aria-current={current ? 'page' : undefined}
        className={cn(
          'flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[0.8125rem] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
          current ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:border-foreground/30',
        )}>
        {children}
      </Link>
    </li>
  );
}

function StepSection({ col, resources, labour, machines }: { col: BoardColumn; resources: ResourceRef[]; labour: LabourOption[]; machines: MachineOption[] }) {
  const busy = col.inProgress.length;
  const cap = col.step.capacity;
  const id = `step-${col.step.code}`;
  return (
    <section aria-labelledby={id} className="grid gap-3 rounded-lg border border-border bg-card p-3 sm:p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-lg font-semibold">{col.step.name}</h2>
        <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
          <span className={cn('font-semibold', col.atCapacity && 'text-foreground')}>{busy}{cap === null ? '' : `/${cap}`}</span> working
          {col.atCapacity && ' · full'} · {col.waiting.length} waiting
        </p>
      </header>
      <Group label="In progress" orders={col.inProgress} col={col} resources={resources} labour={labour} machines={machines} />
      <Group label="Waiting" orders={col.waiting} col={col} resources={resources} labour={labour} machines={machines} />
      {col.approval.length > 0 && (
        <Group label="Awaiting approval" orders={col.approval} col={col} resources={resources} labour={labour} machines={machines} />
      )}
    </section>
  );
}

function Group({ label, orders, col, resources, labour, machines }: {
  label: 'In progress' | 'Waiting' | 'Awaiting approval'; orders: OrderCard[]; col: BoardColumn; resources: ResourceRef[]; labour: LabourOption[]; machines: MachineOption[];
}) {
  return (
    <div className="grid gap-2">
      <h3 className="text-[0.8125rem] font-medium text-muted-foreground">{label} <span className="tabular-nums">({orders.length})</span></h3>
      {orders.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-[0.8125rem] text-muted-foreground">None</p>
      ) : (
        <ul aria-label={`${col.step.name} ${label.toLowerCase()}`} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {orders.map((o) => {
            const recipeIds = new Set(o.operation?.recipe.map((r) => r.resourceId));
            return (
              <li key={o.id}>
                <OrderCardView order={o} href={`/work/orders/${encodeURIComponent(o.code)}`}
                  resources={resources.filter((r) => recipeIds.has(r.id))} labour={labour} machines={machines}
                  atCapacity={col.atCapacity} inProgressCount={col.inProgress.length} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

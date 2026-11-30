import Link from 'next/link';
import { ChevronRight, Cog, UserRound } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { localYmd } from '@/shared/dates';
import { formatQty } from '@/shared/format';
import { getBoard, getKpis, getLabourOptions, getMachineOptions } from '@/modules/production';
import { getConsumptionByDay, listResources } from '@/modules/inventory';
import { cn } from '@/lib/utils';
import { Section } from '@/components/work/section';

export const metadata = { title: 'Overview' };

/**
 * The simple app's home: the status of all orders, what each step is doing, and what the line is
 * using today — the brief's "overview" and "observe resource consumption" on one phone screen.
 */
export default function WorkOverviewPage() {
  const db = getDb();
  const now = new Date();
  const kpis = getKpis(db, now);
  const columns = getBoard(db, now);
  const inProgress = columns.reduce((n, c) => n + c.inProgress.length, 0);

  // What the line used since local midnight (CONSUME movements), per resource.
  const today = localYmd(now);
  const usedToday = new Map(getConsumptionByDay(db, 1, now).filter((r) => r.day === today).map((r) => [r.resourceId, r.quantity]));
  const resources = listResources(db);
  const materials = resources.filter((r) => r.kind === 'MATERIAL');
  const machineTypes = resources.filter((r) => r.kind === 'MACHINE');
  const machines = getMachineOptions(db);
  const people = getLabourOptions(db);
  const working = people.filter((p) => p.busyOn);

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Overview</h1>

      <ul aria-label="Order status" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Count label="Active" value={kpis.active} href="/work/orders?status=ACTIVE" />
        <Count label="In progress" value={inProgress} href="/work/steps" />
        <Count label="Late" value={kpis.late} href="/work/orders?late=1" tone="late" />
        <Count label="At risk" value={kpis.atRisk} href="/work/orders?atRisk=1" tone="risk" />
        <Count label="Completed" value={kpis.completed} href="/work/orders?status=COMPLETED" />
      </ul>

      <Section id="steps" title="Steps" note="Orders at each step now. Tap one to see its orders.">
        <ul aria-label="Steps" className="grid divide-y divide-border">
          {columns.map((c) => {
            const busy = c.inProgress.length;
            const cap = c.step.capacity;
            return (
              <li key={c.step.id}>
                <Link href={`/work/steps?step=${encodeURIComponent(c.step.code)}`}
                  className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-1 py-2.5 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/30">
                  <span className="grid min-w-0 gap-1">
                    <span className="truncate font-medium">{c.step.name}</span>
                    {/* One pip per slot, filled when in use; a station without a limit shows only what runs. */}
                    <span aria-hidden className="flex max-w-48 gap-1">
                      {Array.from({ length: cap ?? Math.max(busy, 1) }, (_, i) => (
                        <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < busy ? 'bg-foreground/70' : 'bg-foreground/12')} />
                      ))}
                    </span>
                  </span>
                  <span className="text-right text-[0.8125rem] tabular-nums text-muted-foreground">
                    <span className={cn('font-semibold', c.atCapacity ? 'text-foreground' : '')}>{busy}{cap === null ? '' : `/${cap}`}</span> working
                    <br />{c.waiting.length} waiting{c.approval.length > 0 && ` · ${c.approval.length} awaiting approval`}
                  </span>
                  <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>

      <div className="grid items-start gap-6 md:grid-cols-2">
        <Section id="materials" title="Materials" note="Available now, and used today.">
          <ul aria-label="Materials" className="grid gap-3">
            {materials.map((m) => {
              const available = Math.max(0, m.available);
              // The bar is measured against three times the minimum, so "low" sits at a third.
              const scale = Math.max(available, (m.lowStockThreshold ?? 0) * 3, 1);
              return (
                <li key={m.id} className="grid gap-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{m.name}</span>
                    <span className={cn('tabular-nums', m.isLow ? 'font-semibold text-risk' : '')}>
                      {formatQty(available, m.unit)}{m.isLow && ' · low'}
                    </span>
                  </span>
                  <span aria-hidden className="h-2 overflow-hidden rounded-full bg-foreground/10">
                    <span className={cn('block h-full rounded-full', m.isLow ? 'bg-risk' : 'bg-foreground/60')}
                      style={{ width: `${Math.round((available / scale) * 100)}%` }} />
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
                    Used today {formatQty(usedToday.get(m.id) ?? 0, m.unit)}
                    {m.lowStockThreshold !== null && <> · min {formatQty(m.lowStockThreshold, m.unit)}</>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>

        <div className="grid content-start gap-6">
          <Section id="machines" title="Machines" note="Running now, and machine time used today.">
            <ul aria-label="Machines" className="grid gap-2">
              {machineTypes.map((t) => {
                const units = machines.filter((m) => m.typeId === t.id);
                const running = units.filter((m) => m.busyOn).length;
                return (
                  <li key={t.id} className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <Cog aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{t.name}</span>
                    </span>
                    <span className="shrink-0 text-right text-[0.8125rem] tabular-nums text-muted-foreground">
                      <span className="font-medium text-foreground">{running}/{units.length}</span> running ·{' '}
                      {formatQty(usedToday.get(t.id) ?? 0, t.unit)} today
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section id="people" title="People" note={`${working.length} of ${people.length} working on an order now.`}>
            {working.length === 0 ? (
              <p className="text-muted-foreground">Nobody is on a step right now.</p>
            ) : (
              <ul aria-label="Working now" className="grid gap-2">
                {working.map((p) => (
                  <li key={p.id} className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <UserRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{p.name}</span>
                    </span>
                    <Link href={`/work/orders/${encodeURIComponent(p.busyOn!)}`}
                      className="shrink-0 rounded-sm font-medium tabular-nums underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      {p.busyOn}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

function Count({ label, value, href, tone }: { label: string; value: number; href: string; tone?: 'late' | 'risk' }) {
  const alert = value > 0 && tone;
  return (
    <li>
      <Link href={href}
        className={cn(
          'grid h-full gap-0.5 rounded-lg border border-border bg-card px-3 py-2.5 outline-none hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/30',
          alert === 'late' && 'border-l-2 border-l-late', alert === 'risk' && 'border-l-2 border-l-risk',
        )}>
        <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
        <span className={cn('text-2xl font-semibold tabular-nums', alert === 'late' && 'text-late', alert === 'risk' && 'text-risk')}>{value}</span>
      </Link>
    </li>
  );
}

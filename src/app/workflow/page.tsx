import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { getProductByCode, listProducts, listStations } from '@/modules/catalog';

export const metadata = { title: 'Workflow' };

const RULES = [
  { title: 'Starting an order', text: 'Starting a step reserves the materials it needs. It is blocked when stock is short or the step is already at capacity (R2, R3).' },
  { title: 'Completing a step', text: 'Completing records what was actually used. That may go above the plan, but only by what is still free (R4).' },
  { title: 'Routes', text: 'Each order copies its product\'s operations and recipe when it is created, so later product edits do not change orders already on the line.' },
  { title: 'Failed inspection', text: 'An order that fails inspection goes back to an earlier operation on its own route and uses resources again when it restarts (R6).' },
  { title: 'Cancelling', text: 'Cancelling releases anything reserved, but material already consumed stays consumed (R7).' },
];

export default function WorkflowPage() {
  const db = getDb();
  const stations = listStations(db, { includeArchived: true });
  // Which products route through each station (and at which operation of their SOP).
  const routes = listProducts(db, { includeArchived: true })
    .map((p) => getProductByCode(db, p.code)!)
    .flatMap((p) => p.operations.map((o) => ({ stationId: o.stationId, product: p.name, sequence: o.sequence, active: p.active })));
  return (
    <>
      <PageHeader title="Workflow" description="The stations on the line, in board order, with their capacity and the products that route through them." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ol aria-label="Stations" className="grid min-w-0 grid-cols-1 gap-3 lg:col-span-2">
          {stations.map((s, i) => {
            const here = routes.filter((r) => r.stationId === s.id);
            return (
              <li key={s.id} className="rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span aria-hidden className="grid size-7 place-items-center rounded-full border border-border text-[0.8125rem] font-medium tabular-nums">{i + 1}</span>
                  <h3 className="text-base font-semibold">{s.name}</h3>
                  {s.isInspection && <Badge variant="outline">Inspection</Badge>}
                  {!s.active && <Badge variant="outline" className="text-muted-foreground">Archived</Badge>}
                  <span className="ml-auto text-[0.8125rem] text-muted-foreground tabular-nums">
                    Capacity {s.capacity} at a time
                  </span>
                </div>
                {s.description && <p className="mt-2 max-w-[70ch] text-muted-foreground">{s.description}</p>}
                {here.length > 0 ? (
                  <p className="mt-3 text-[0.8125rem]">
                    <span className="text-muted-foreground">Products: </span>
                    {here.map((r, j) => (
                      <span key={`${r.product}-${r.sequence}`}>
                        {j > 0 && ', '}
                        {r.product}
                        <span className="text-muted-foreground"> (op {r.sequence}{r.active ? '' : ', archived'})</span>
                      </span>
                    ))}
                  </p>
                ) : (
                  <p className="mt-3 text-[0.8125rem] text-muted-foreground">No product routes through this station.</p>
                )}
              </li>
            );
          })}
        </ol>

        <section aria-labelledby="rules-h" className="h-fit rounded-lg border border-border bg-card p-4">
          <h2 id="rules-h" className="text-base font-semibold">How the rules work</h2>
          <dl className="mt-3 grid gap-3">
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

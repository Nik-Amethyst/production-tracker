import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { getWorkflow } from '@/modules/production';
import { listResources } from '@/modules/inventory';
import { formatQty } from '@/shared/format';

export const metadata = { title: 'Workflow' };

const KIND: Record<string, string> = { MACHINE: 'Machine', LABOUR: 'Labour', MATERIAL: 'Material' };
const th = 'px-3 py-2 text-left font-normal';

const RULES = [
  { title: 'Starting an order', text: 'Starting a step reserves the materials it needs. It is blocked when stock is short or the step is already at capacity (R2, R3).' },
  { title: 'Completing a step', text: 'Completing records what was actually used. That may go above the plan, but only by what is still free (R4).' },
  { title: 'Failed inspection', text: 'An order that fails inspection goes back to an earlier step and uses resources again when it restarts (R6).' },
  { title: 'Cancelling', text: 'Cancelling releases anything reserved, but material already consumed stays consumed (R7).' },
];

export default function WorkflowPage() {
  const db = getDb();
  const steps = getWorkflow(db);
  const res = new Map(listResources(db).map((r) => [r.id, r]));
  return (
    <>
      <PageHeader title="Workflow" description="The seven steps every order passes through, with their capacity and recipes." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ol aria-label="Steps" className="grid min-w-0 grid-cols-1 gap-3 lg:col-span-2">
          {steps.map((s) => (
            <li key={s.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span aria-hidden className="grid size-7 place-items-center rounded-full border border-border text-[0.8125rem] font-medium tabular-nums">{s.sequence}</span>
                <h3 className="text-base font-semibold"><span className="sr-only">Step {s.sequence}: </span>{s.name}</h3>
                {s.isInspection && <Badge variant="outline">Inspection</Badge>}
                <span className="ml-auto text-[0.8125rem] text-muted-foreground tabular-nums">
                  Capacity {s.capacity} at a time
                </span>
              </div>
              {s.description && <p className="mt-2 max-w-[70ch] text-muted-foreground">{s.description}</p>}
              {s.recipe.length > 0 ? (
                <div className="relative mt-3 overflow-x-auto">
                  <table aria-label={`Recipe for ${s.name}`} className="w-full min-w-[24rem] text-sm tabular-nums">
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className={th}>Resource</th>
                        <th scope="col" className={th}>Per unit</th>
                        <th scope="col" className={th}>Kind</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.recipe.map((l) => {
                        const r = res.get(l.resourceId);
                        return (
                          <tr key={l.resourceId} className="border-b border-border last:border-0">
                            <td className="px-3 py-2">{r?.name ?? `Resource ${l.resourceId}`}</td>
                            <td className="px-3 py-2">{formatQty(l.quantityPerUnit, r?.unit ?? '')}</td>
                            <td className="px-3 py-2 text-muted-foreground">{r ? KIND[r.kind] ?? r.kind : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 text-[0.8125rem] text-muted-foreground">No resources consumed.</p>
              )}
            </li>
          ))}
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

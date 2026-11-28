'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { startStepAction } from '@/app/actions';
import type { LabourOption, OrderCard, StepDef } from '@/modules/production';
import { formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import type { ResourceRef } from './complete-dialog';

const selectClass = 'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20';

export type StartDialogProps = {
  order: Pick<OrderCard, 'id' | 'code' | 'product' | 'quantity' | 'version'>;
  /** The operation the order waits at, with its copied recipe. */
  step: StepDef;
  /** Names and units of the recipe's resources. */
  resources: ResourceRef[];
  /** Every active person; the dialog keeps those whose role works at this station. */
  labour: LabourOption[];
};

/**
 * Start = choose who does the step, then confirm (ADR-32). The free people whose role works at
 * this station are offered, the first preselected; the server checks it all again, so a person
 * taken by someone else in the meantime comes back as a message here, with fresh choices.
 */
export function StartDialog({ order, step, resources, labour }: StartDialogProps) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  // The order as it was when the dialog opened: a change made meanwhile is refused, not applied.
  const [version, setVersion] = useState(order.version);
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setVersion(order.version);
      setOpen(next);
      if (!next) setFormKey((k) => k + 1);
    }}>
      <DialogTrigger render={<Button size="sm" />} aria-label={`Start ${order.code}`}>Start</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{`Start ${step.name}`}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{order.code}</span> · {order.product} · qty {order.quantity}.
            Choose who does this step.
          </DialogDescription>
        </DialogHeader>
        <StartForm key={formKey} order={{ ...order, version }} step={step} resources={resources} labour={labour}
          onDone={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

function StartForm({ order, step, resources, labour, onDone }: StartDialogProps & { onDone: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const qualified = labour.filter((l) => l.stationIds.includes(step.stationId));
  const free = qualified.filter((l) => l.busyOn === null);
  const busy = qualified.filter((l) => l.busyOn !== null);
  const [chosen, setChosen] = useState<number | null>(free[0]?.id ?? null);
  // The board refreshes while the dialog is open: if the chosen person was taken, fall back to the first free one.
  const selected = free.some((l) => l.id === chosen) ? chosen : free[0]?.id ?? null;

  const lines = step.recipe.map((r) => {
    const res = resources.find((x) => x.id === r.resourceId);
    return { id: r.resourceId, name: res?.name ?? `Resource ${r.resourceId}`, qty: formatQty(roundQty(r.quantityPerUnit * order.quantity), res?.unit ?? '') };
  });

  function submit() {
    if (selected === null) return;
    startTransition(async () => {
      const res = await startStepAction(order.id, order.version, selected);
      if (res.ok) {
        toast.success(res.message);
        onDone();
        return;
      }
      router.refresh();
      if (res.field === 'labourId') {
        // Taken or archived since the board was drawn: say so here; the refreshed list replaces the choice.
        setError(res.error);
        return;
      }
      // The order changed, the station filled up, or stock ran short: the board has the answer.
      toast.error(res.error);
      onDone();
    });
  }

  const errorId = `${uid}-error`;
  return (
    <form noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {lines.length > 0 && (
        <div className="grid gap-1">
          <p className="text-sm font-medium">This step uses</p>
          <ul className="grid gap-0.5 text-sm" aria-label="This step uses">
            {lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-4">
                <span>{l.name}</span><span className="tabular-nums text-muted-foreground">{l.qty}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {free.length > 0 ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${uid}-labour`}>Who does it</Label>
          <select id={`${uid}-labour`} name="labourId" className={selectClass} value={selected ?? ''}
            onChange={(e) => { setChosen(Number(e.target.value)); setError(null); }}
            aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}>
            {free.map((l) => <option key={l.id} value={l.id}>{`${l.name} — ${l.roleName}`}</option>)}
          </select>
          {busy.length > 0 && (
            <p className="text-[0.8125rem] text-muted-foreground">
              Busy: {busy.map((l) => `${l.name} (${l.busyOn})`).join(', ')}
            </p>
          )}
        </div>
      ) : (
        <p role="status" className="rounded-md bg-muted px-2.5 py-2">
          {qualified.length === 0
            ? `No role works at ${step.name} yet. Link one under Setup → Labour.`
            : `Everyone who can work at ${step.name} is busy: ${busy.map((l) => `${l.name} (${l.busyOn})`).join(', ')}.`}
        </p>
      )}
      {error && <p id={errorId} role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{error}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending || selected === null}>{pending ? 'Starting…' : 'Start'}</Button>
      </DialogFooter>
    </form>
  );
}

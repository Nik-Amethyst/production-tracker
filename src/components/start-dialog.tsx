'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { startStepAction } from '@/app/actions';
import type { LabourOption, MachineOption, OrderCard, StepDef } from '@/modules/production';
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
  /** Every active machine at a station; the dialog keeps those at this station of a type the step books. */
  machines: MachineOption[];
};

/**
 * Start = choose who does the step and, when it books machine hours, which machine runs it; then
 * confirm (ADR-32, ADR-34). The free people whose role works at
 * this station are offered, the first preselected; the server checks it all again, so a person
 * taken by someone else in the meantime comes back as a message here, with fresh choices.
 */
export function StartDialog({ order, step, resources, labour, machines }: StartDialogProps) {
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
            <span className="font-medium text-foreground">{order.code}</span> · {order.product} · qty {order.quantity}.{' '}
            {usesMachine(step, resources) ? 'Choose who does this step and which machine runs it.' : 'Choose who does this step.'}
          </DialogDescription>
        </DialogHeader>
        <StartForm key={formKey} order={{ ...order, version }} step={step} resources={resources} labour={labour} machines={machines}
          onDone={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

/** Does the step book hours on a machine type? Then Start needs a machine (ADR-34). */
function usesMachine(step: StepDef, resources: ResourceRef[]): boolean {
  return step.recipe.some((r) => resources.find((x) => x.id === r.resourceId)?.kind === 'MACHINE');
}

/** Free first by ID; whoever is taken meanwhile drops out and the first free one is chosen instead. */
function useChoice<T extends { id: number; busyOn: string | null }>(options: T[]) {
  const free = options.filter((o) => o.busyOn === null);
  const [chosen, setChosen] = useState<number | null>(free[0]?.id ?? null);
  const selected = free.some((o) => o.id === chosen) ? chosen : free[0]?.id ?? null;
  return { free, busy: options.filter((o) => o.busyOn !== null), selected, setChosen };
}

function StartForm({ order, step, resources, labour, machines, onDone }: StartDialogProps & { onDone: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<{ field: 'labourId' | 'machineId'; message: string } | null>(null);
  const qualified = labour.filter((l) => l.stationIds.includes(step.stationId));
  // The board refreshes while the dialog is open: if the chosen one was taken, fall back to the first free one.
  const { free, busy, selected, setChosen } = useChoice(qualified);
  const needsMachine = usesMachine(step, resources);
  const fitting = needsMachine
    ? machines.filter((m) => m.stationId === step.stationId && step.recipe.some((r) => r.resourceId === m.typeId))
    : [];
  const mc = useChoice(fitting);
  const ready = selected !== null && (!needsMachine || mc.selected !== null);

  const lines = step.recipe.map((r) => {
    const res = resources.find((x) => x.id === r.resourceId);
    return { id: r.resourceId, name: res?.name ?? `Resource ${r.resourceId}`, qty: formatQty(roundQty(r.quantityPerUnit * order.quantity), res?.unit ?? '') };
  });

  function submit() {
    if (!ready) return;
    startTransition(async () => {
      const res = await startStepAction(order.id, order.version, selected, needsMachine ? mc.selected : null);
      if (res.ok) {
        toast.success(res.message);
        onDone();
        return;
      }
      router.refresh();
      if (res.field === 'labourId' || res.field === 'machineId') {
        // Taken or archived since the board was drawn: say so here; the refreshed list replaces the choice.
        setError({ field: res.field, message: res.error });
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
            aria-invalid={error?.field === 'labourId' ? true : undefined} aria-describedby={error?.field === 'labourId' ? errorId : undefined}>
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
      {needsMachine && (mc.free.length > 0 ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${uid}-machine`}>Machine</Label>
          <select id={`${uid}-machine`} name="machineId" className={selectClass} value={mc.selected ?? ''}
            onChange={(e) => { mc.setChosen(Number(e.target.value)); setError(null); }}
            aria-invalid={error?.field === 'machineId' ? true : undefined} aria-describedby={error?.field === 'machineId' ? errorId : undefined}>
            {mc.free.map((m) => <option key={m.id} value={m.id}>{`${m.code} — ${m.name}`}</option>)}
          </select>
          {mc.busy.length > 0 && (
            <p className="text-[0.8125rem] text-muted-foreground">
              Running: {mc.busy.map((m) => `${m.code} (${m.busyOn})`).join(', ')}
            </p>
          )}
        </div>
      ) : (
        <p role="status" className="rounded-md bg-muted px-2.5 py-2">
          {fitting.length === 0
            ? `No machine for this step stands at ${step.name}. Add one under Setup → Machines.`
            : `Every machine for this step is running: ${mc.busy.map((m) => `${m.code} (${m.busyOn})`).join(', ')}.`}
        </p>
      ))}
      {error && <p id={errorId} role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{error.message}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending || !ready}>{pending ? 'Starting…' : 'Start'}</Button>
      </DialogFooter>
    </form>
  );
}

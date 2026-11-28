'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { completeStepAction, failInspectionAction } from '@/app/actions';
import type { OrderCard, StepDef } from '@/modules/production';
import type { FreeLot, ResourceView } from '@/modules/inventory';
import { takeInOrder } from '@/shared/fifo';
import { formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

type Mode = 'complete' | 'fail';

/** A recipe resource's name and unit; materials also carry their free lots, oldest first (ADR-26). */
export type ResourceRef = Pick<ResourceView, 'id' | 'name' | 'unit'> & { kind?: ResourceView['kind']; lots?: FreeLot[] };
type StepRef = Pick<StepDef, 'id' | 'name' | 'sequence'>;

export type CompleteDialogProps = {
  order: Pick<OrderCard, 'id' | 'code' | 'product' | 'quantity' | 'version'>;
  /** The step the order is in progress at, with its recipe. */
  step: StepDef;
  /** Resource names and units; only the step's recipe resources are needed. */
  resources: ResourceRef[];
  /** The order's own route; fail mode offers the operations before `step`. */
  steps: StepRef[];
  mode?: Mode;
  className?: string;
};

/** Verb shown on the trigger and in the title: inspection steps pass or fail, others complete. */
function verb(step: StepDef, mode: Mode): string {
  if (mode === 'fail') return 'Fail';
  return step.isInspection ? 'Pass' : 'Complete';
}

/**
 * Records actual resource usage for an in-progress step and completes it (or, in fail mode,
 * fails the inspection and sends the order back). Carries its own trigger button so the board
 * card and the order detail page use it the same way.
 */
export function CompleteDialog(props: CompleteDialogProps) {
  const { mode = 'complete', className } = props;
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  // What the operator saw when they opened the dialog. AutoRefresh keeps replacing the props
  // while it is open; submitting the snapshot (not the latest version) is what lets the server
  // refuse a change made in the meantime instead of silently applying it to a different state.
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const view = snapshot ?? props;
  const label = verb(props.step, mode);
  const viewLabel = verb(view.step, mode);
  const close = () => { setOpen(false); setFormKey((k) => k + 1); };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setSnapshot(snapshotOf(props));
        setOpen(next);
        if (!next) setFormKey((k) => k + 1); // closing discards edits
      }}
    >
      <DialogTrigger
        render={<Button size="sm" variant={mode === 'fail' ? 'outline' : 'default'} className={className} />}
        aria-label={`${label} ${props.order.code}`}
      >
        {label}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{`${viewLabel} ${view.step.name}`}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{view.order.code}</span> · {view.order.product} · qty {view.order.quantity}.{' '}
            {mode === 'fail'
              ? 'Record what the inspection used, then choose where the order goes back to wait.'
              : 'Actual usage starts at the plan; change any line that differed.'}
          </DialogDescription>
        </DialogHeader>
        <CompleteForm key={formKey} order={view.order} step={view.step} resources={view.resources} steps={view.steps} mode={mode} submitLabel={viewLabel} onDone={close} />
      </DialogContent>
    </Dialog>
  );
}

type Snapshot = Pick<CompleteDialogProps, 'order' | 'step' | 'resources' | 'steps'>;

function snapshotOf({ order, step, resources, steps }: CompleteDialogProps): Snapshot {
  return {
    order: { id: order.id, code: order.code, product: order.product, quantity: order.quantity, version: order.version },
    step: { ...step, recipe: step.recipe.map((r) => ({ ...r })) },
    resources, steps,
  };
}

type Errors = { field?: string; message: string } | null;

/** Which lots this actual quantity comes out of, oldest first: what the server will record (ADR-26). */
function lotPreview(lots: FreeLot[], raw: string, unit: string): string {
  const q = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(q) || q <= 0) return 'No material taken';
  const { picks, short } = takeInOrder(lots, q);
  if (short > 0) return `Only ${formatQty(roundQty(q - short), unit)} in free lots`;
  const name = (lot: string) => lot || 'no lot';
  return picks.length === 1
    ? `From lot ${name(picks[0].bucket.lot)}`
    : `From lots ${picks.map((p) => `${name(p.bucket.lot)} (${formatQty(p.quantity, unit)})`).join(', ')}`;
}

function CompleteForm({
  order, step, resources, steps, mode, submitLabel, onDone,
}: Snapshot & { mode: Mode; submitLabel: string; onDone: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Errors>(null);

  const lines = step.recipe.map((r) => {
    const res = resources.find((x) => x.id === r.resourceId);
    return {
      resourceId: r.resourceId,
      name: res?.name ?? `Resource ${r.resourceId}`,
      unit: res?.unit ?? '',
      lots: res?.lots,
      planned: roundQty(r.quantityPerUnit * order.quantity),
    };
  });
  const [actuals, setActuals] = useState<Record<number, string>>(
    () => Object.fromEntries(lines.map((l) => [l.resourceId, String(l.planned)])),
  );

  const earlier = steps.filter((s) => s.sequence < step.sequence).sort((a, b) => a.sequence - b.sequence);
  const [reworkOperationId, setReworkStepId] = useState<string>(() => String(earlier.at(-1)?.id ?? ''));
  const [reason, setReason] = useState('');

  const id = (name: string) => `${uid}-${name}`;
  const fieldError = (...names: string[]) =>
    errors?.field && names.includes(errors.field) ? errors.message : undefined;
  const actualsError = fieldError('actuals', 'quantity');
  const reasonError = fieldError('reason');
  const reworkError = fieldError('reworkOperationId');

  function submit() {
    const lineInput = lines.map((l) => {
      const raw = (actuals[l.resourceId] ?? '').trim();
      return { resourceId: l.resourceId, quantity: raw === '' ? Number.NaN : Number(raw) };
    });
    startTransition(async () => {
      const res = mode === 'fail'
        ? await failInspectionAction(order.id, order.version, lineInput, Number(reworkOperationId), reason)
        : await completeStepAction(order.id, order.version, lineInput);
      if (res.ok) {
        toast.success(res.message);
        onDone();
        return;
      }
      if (res.field && ['actuals', 'quantity', 'reason', 'reworkOperationId'].includes(res.field)) {
        setErrors({ field: res.field, message: res.error });
        return;
      }
      // Rule or conflict: say so and re-read the page. When the order changed or vanished
      // ("This order changed — refreshed.") the snapshot is out of date, so close; reopening
      // starts from the fresh data. Otherwise (e.g. over available stock) keep the edits.
      setErrors(null);
      toast.error(res.error);
      if (res.stale) onDone();
      router.refresh();
    });
  }

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className="grid gap-2" aria-describedby={actualsError ? id('actuals-error') : undefined}>
        <legend className="mb-2 text-sm font-medium">Resource usage</legend>
        {/* A step with no materials or machines (Design Review since labour left the recipe, ADR-32). */}
        {lines.length === 0 && <p className="text-muted-foreground">Nothing to record: this step uses no materials or machines.</p>}
        {lines.length > 0 && <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="text-left">
              <th scope="col" className="pb-1.5 font-normal">Resource</th>
              <th scope="col" className="pb-1.5 text-right font-normal">Planned</th>
              <th scope="col" className="pb-1.5 pl-4 font-normal">Actual</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.resourceId} className="border-t border-border">
                <th scope="row" className="py-2 pr-2 text-left font-normal">
                  {l.name}
                  {l.lots && (
                    <span id={id(`lots-${l.resourceId}`)} data-testid="lot-preview" className="block text-xs text-muted-foreground">
                      {lotPreview(l.lots, actuals[l.resourceId] ?? '', l.unit)}
                    </span>
                  )}
                </th>
                <td className="py-2 text-right whitespace-nowrap text-muted-foreground">{formatQty(l.planned, l.unit)}</td>
                <td className="py-2 pl-4">
                  <span className="flex items-center gap-2">
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      aria-label={`Actual ${l.name}`}
                      aria-describedby={l.lots ? id(`lots-${l.resourceId}`) : undefined}
                      aria-invalid={actualsError ? true : undefined}
                      className="h-8 w-24 text-right"
                      value={actuals[l.resourceId] ?? ''}
                      onChange={(e) => {
                        const v = e.currentTarget.value;
                        setActuals((a) => ({ ...a, [l.resourceId]: v }));
                      }}
                    />
                    <span className="w-10 text-muted-foreground">{l.unit}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>}
        {actualsError && (
          <p id={id('actuals-error')} className="text-[0.8125rem] text-destructive">{actualsError}</p>
        )}
      </fieldset>

      {mode === 'fail' && (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor={id('reason')}>Reason</Label>
            <Textarea
              id={id('reason')}
              name="reason"
              required
              maxLength={500}
              placeholder="e.g. Porosity found in CT scan"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              {...(reasonError ? { 'aria-invalid': true, 'aria-describedby': id('reason-error') } : {})}
            />
            {reasonError && <p id={id('reason-error')} className="text-[0.8125rem] text-destructive">{reasonError}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label id={id('rework-label')} htmlFor={id('rework')}>Send back to</Label>
            <Select
              items={earlier.map((s) => ({ value: String(s.id), label: s.name }))}
              value={reworkOperationId}
              onValueChange={(v) => setReworkStepId(String(v ?? ''))}
            >
              <SelectTrigger
                id={id('rework')}
                aria-labelledby={id('rework-label')}
                className="w-full"
                {...(reworkError ? { 'aria-invalid': true, 'aria-describedby': id('rework-error') } : {})}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {earlier.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[0.8125rem] text-muted-foreground">
              It waits there again, and its rework count goes up by one.
            </p>
            {reworkError && <p id={id('rework-error')} className="text-[0.8125rem] text-destructive">{reworkError}</p>}
          </div>
        </>
      )}

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" variant={mode === 'fail' ? 'destructive' : 'default'} disabled={pending}>
          {pending ? 'Saving…' : mode === 'fail' ? 'Fail inspection' : submitLabel === 'Pass' ? 'Pass inspection' : 'Complete step'}
        </Button>
      </DialogFooter>
    </form>
  );
}

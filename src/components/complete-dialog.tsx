'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { completeStepAction, failInspectionAction } from '@/app/actions';
import type { OrderCard, StepDef } from '@/modules/production';
import type { ResourceView } from '@/modules/inventory';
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
import { useOperatorName } from './operator-name';

type Mode = 'complete' | 'fail';
type StepRef = Pick<StepDef, 'id' | 'name' | 'sequence'>;

export type CompleteDialogProps = {
  order: Pick<OrderCard, 'id' | 'code' | 'product' | 'quantity' | 'version'>;
  /** The step the order is in progress at, with its recipe. */
  step: StepDef;
  /** Resource names and units; only the step's recipe resources are needed. */
  resources: Pick<ResourceView, 'id' | 'name' | 'unit'>[];
  /** The workflow (StepDef[] or StepInfo[]); fail mode offers the steps before `step`. */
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
  const { order, step, mode = 'complete', className } = props;
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const label = verb(step, mode);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFormKey((k) => k + 1); // closing discards edits
      }}
    >
      <DialogTrigger
        render={<Button size="sm" variant={mode === 'fail' ? 'outline' : 'default'} className={className} />}
        aria-label={`${label} ${order.code}`}
      >
        {label}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{`${label} ${step.name}`}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{order.code}</span> · {order.product} · qty {order.quantity}.{' '}
            {mode === 'fail'
              ? 'Record what the inspection used, then choose where the order goes back to wait.'
              : 'Actual usage starts at the plan; change any line that differed.'}
          </DialogDescription>
        </DialogHeader>
        <CompleteForm key={formKey} {...props} mode={mode} submitLabel={label}
          onDone={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

type Errors = { field?: string; message: string } | null;

function CompleteForm({
  order, step, resources, steps, mode, submitLabel, onDone,
}: CompleteDialogProps & { mode: Mode; submitLabel: string; onDone: () => void }) {
  const operator = useOperatorName();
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
      planned: roundQty(r.quantityPerUnit * order.quantity),
    };
  });
  const [actuals, setActuals] = useState<Record<number, string>>(
    () => Object.fromEntries(lines.map((l) => [l.resourceId, String(l.planned)])),
  );

  const earlier = steps.filter((s) => s.sequence < step.sequence).sort((a, b) => a.sequence - b.sequence);
  const [reworkStepId, setReworkStepId] = useState<string>(() => String(earlier.at(-1)?.id ?? ''));
  const [reason, setReason] = useState('');

  const id = (name: string) => `${uid}-${name}`;
  const fieldError = (...names: string[]) =>
    errors?.field && names.includes(errors.field) ? errors.message : undefined;
  const actualsError = fieldError('actuals', 'quantity');
  const reasonError = fieldError('reason');
  const reworkError = fieldError('reworkStepId');

  function submit() {
    const lineInput = lines.map((l) => {
      const raw = (actuals[l.resourceId] ?? '').trim();
      return { resourceId: l.resourceId, quantity: raw === '' ? Number.NaN : Number(raw) };
    });
    startTransition(async () => {
      const res = mode === 'fail'
        ? await failInspectionAction(order.id, order.version, lineInput, Number(reworkStepId), reason, operator)
        : await completeStepAction(order.id, order.version, lineInput, operator);
      if (res.ok) {
        toast.success(res.message);
        onDone();
        return;
      }
      if (res.field && ['actuals', 'quantity', 'reason', 'reworkStepId'].includes(res.field)) {
        setErrors({ field: res.field, message: res.error });
        return;
      }
      // Rule or conflict (e.g. "This order changed — refreshed."): say so and re-read the board.
      // The dialog stays open on the fresh data; if the order moved on, its card (and this) goes.
      setErrors(null);
      toast.error(res.error);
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
        <table className="w-full text-sm">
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
                <th scope="row" className="py-2 pr-2 text-left font-normal">{l.name}</th>
                <td className="py-2 text-right whitespace-nowrap text-muted-foreground">{formatQty(l.planned, l.unit)}</td>
                <td className="py-2 pl-4">
                  <span className="flex items-center gap-2">
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      aria-label={`Actual ${l.name}`}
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
        </table>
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
              value={reworkStepId}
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

'use client';

import { useId, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { ActionResult } from '@/app/actions';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/components/permissions';
import type { Permission } from '@/modules/identity';

export type FormField = {
  name: string;
  label: string;
  type: 'text' | 'number' | 'textarea' | 'select' | 'checkbox' | 'password';
  value?: string | boolean;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Shown but not editable (a code is fixed after creation). */
  readOnly?: boolean;
  placeholder?: string;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number | 'any';
  /** A select that may be left empty shows this as its blank option. */
  blank?: string;
  /** Shown (and submitted) only while the select `field` has `value`, e.g. the number for "Input". */
  showWhen?: { field: string; value: string };
  /** A heading shown above this field, to group a run of checkboxes. */
  group?: string;
};

const selectClass = 'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20';

/**
 * Create/edit dialog driven by a field list. Values are submitted as raw strings (checkboxes as
 * booleans) to a server action, which does the parsing; `extra` carries the row id when editing.
 */
function EntityDialogInner({
  triggerLabel, triggerAriaLabel, primary, title, description, fields, action, extra, submitLabel = 'Save', successMessage, onSuccess,
}: {
  triggerLabel: ReactNode; triggerAriaLabel?: string; primary?: boolean; title: string; description?: string; fields: FormField[];
  action: (input: Record<string, unknown>) => Promise<ActionResult>;
  extra?: Record<string, unknown>; submitLabel?: string; successMessage?: string;
  /** Runs after a successful save (e.g. to navigate to the new record). */
  onSuccess?: (res: Extract<ActionResult, { ok: true }>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setFormKey((k) => k + 1); }}>
      <DialogTrigger
        render={<Button variant={primary ? 'default' : 'ghost'} size={primary ? 'default' : 'sm'} />}
        aria-label={triggerAriaLabel}>
        {triggerLabel}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <EntityForm key={formKey} fields={fields} action={action} extra={extra} submitLabel={submitLabel}
          successMessage={successMessage} onSuccess={onSuccess} onDone={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

function EntityForm({
  fields, action, extra, submitLabel, successMessage, onSuccess, onDone,
}: {
  fields: FormField[]; action: (input: Record<string, unknown>) => Promise<ActionResult>;
  extra?: Record<string, unknown>; submitLabel: string; successMessage?: string; onDone: () => void;
  onSuccess?: (res: Extract<ActionResult, { ok: true }>) => void;
}) {
  const uid = useId();
  const router = useRouter();
  const id = (name: string) => `${uid}-${name}`;
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  // Current values of the selects other fields depend on (showWhen).
  const watched = new Set(fields.flatMap((f) => (f.showWhen ? [f.showWhen.field] : [])));
  const [selected, setSelected] = useState<Record<string, string>>(() => Object.fromEntries(
    fields.filter((f) => watched.has(f.name)).map((f) => [f.name, String(f.value ?? '')]),
  ));
  const shown = (f: FormField) => !f.showWhen || selected[f.showWhen.field] === f.showWhen.value;

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const input: Record<string, unknown> = { ...extra };
    for (const f of fields) {
      if (f.readOnly || !shown(f)) continue;
      input[f.name] = f.type === 'checkbox' ? data.get(f.name) !== null : String(data.get(f.name) ?? '');
    }
    startTransition(async () => {
      const res = await action(input);
      if (res.ok) {
        toast.success(successMessage ?? res.message);
        onDone();
        onSuccess?.(res);
        return;
      }
      if (res.stale) {
        // Someone else saved or deleted this record since the form opened (ADR-33): the form shows
        // old values, so close it, say why, and re-read the page; reopening shows the latest.
        toast.error(res.error);
        onDone();
        router.refresh();
        return;
      }
      setError({ field: res.field, message: res.error });
      if (res.field) (form.elements.namedItem(res.field) as HTMLElement | null)?.focus?.();
    });
  }

  const known = fields.map((f) => f.name);
  const formError = error && (!error.field || !known.includes(error.field)) ? error.message : null;

  return (
    <form noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(e.currentTarget); }}>
      {fields.filter(shown).map((f) => {
        const heading = f.group && <p key={`${f.name}-group`} className="-mb-2 font-medium">{f.group}</p>;
        const fieldError = error?.field === f.name ? error.message : undefined;
        const aria = fieldError ? { 'aria-invalid': true, 'aria-describedby': `${id(f.name)}-error` } : {};
        if (f.type === 'checkbox') {
          return [heading, (
            <label key={f.name} className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" name={f.name} defaultChecked={f.value === true} className="mt-0.5 size-4 shrink-0 accent-primary" />
              {/* Label and hint flow as one line of text, so a long hint wraps under it, not beside it. */}
              <span>{f.label}{f.hint && <span className="text-muted-foreground"> {f.hint}</span>}</span>
            </label>
          )];
        }
        return (
          <div key={f.name} className="grid gap-1.5">
            <Label htmlFor={id(f.name)}>
              {f.label}
              {f.hint && <span className="font-normal text-muted-foreground"> {f.hint}</span>}
            </Label>
            {f.type === 'select' ? (
              <select id={id(f.name)} name={f.name} defaultValue={String(f.value ?? '')} disabled={f.readOnly}
                onChange={watched.has(f.name) ? (e) => setSelected((v) => ({ ...v, [f.name]: e.target.value })) : undefined}
                className={selectClass} {...aria}>
                {f.blank !== undefined && <option value="">{f.blank}</option>}
                {f.blank === undefined && f.value === undefined && <option value="" disabled>Choose…</option>}
                {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'textarea' ? (
              <Textarea id={id(f.name)} name={f.name} defaultValue={String(f.value ?? '')} maxLength={f.maxLength} {...aria} />
            ) : (
              <Input id={id(f.name)} name={f.name} type={f.type} defaultValue={String(f.value ?? '')}
                readOnly={f.readOnly} disabled={f.readOnly} autoComplete={f.type === 'password' ? 'new-password' : 'off'} maxLength={f.maxLength}
                min={f.min} max={f.max} step={f.step} placeholder={f.placeholder}
                inputMode={f.type === 'number' ? 'decimal' : undefined} {...aria} />
            )}
            {fieldError && <p id={`${id(f.name)}-error`} className="text-[0.8125rem] text-destructive">{fieldError}</p>}
          </div>
        );
      })}
      {formError && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{formError}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : submitLabel}</Button>
      </DialogFooter>
    </form>
  );
}

/** Rendered only for a role with `permission` (default setup.manage, ADR-30); the action checks again. */
export function EntityDialog({ permission = 'setup.manage', ...props }: React.ComponentProps<typeof EntityDialogInner> & { permission?: Permission }) {
  return useCan(permission) ? <EntityDialogInner {...props} /> : null;
}

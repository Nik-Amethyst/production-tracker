'use client';

import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { toast } from 'sonner';
import type { ActionResult } from '@/app/actions';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useCan } from '@/components/permissions';
import type { Permission } from '@/modules/identity';

// Each control below renders only for a role with `permission` (default setup.manage, ADR-30);
// the actions check again.
type Gate = { permission?: Permission };

/** Archive or restore in one click; failures come back as a toast. */
function ArchiveButtonInner({
  name, active, action, verbs = ['Archive', 'Restore'],
}: { name: string; active: boolean; action: (active: boolean) => Promise<ActionResult>; verbs?: [string, string] }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="ghost" size="sm" disabled={pending} aria-label={`${active ? verbs[0] : verbs[1]} ${name}`}
      onClick={() => startTransition(async () => {
        const res = await action(!active);
        if (res.ok) toast.success(res.message);
        else toast.error(res.error);
      })}>
      {active ? verbs[0] : verbs[1]}
    </Button>
  );
}

/** Delete after a confirmation. A refusal (IN_USE) stays in the dialog so the reason is read, not missed. */
function DeleteButtonInner({
  name, noun, action, description,
}: { name: string; noun: string; action: () => Promise<ActionResult>; description?: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(null); }}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" />}
        aria-label={`Delete ${name}`}>
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Delete ${name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {description ?? `This permanently deletes the ${noun}. It only works if nothing refers to it; otherwise archive it instead.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{error ? 'Close' : 'Keep'}</AlertDialogCancel>
          {!error && (
            <AlertDialogAction variant="destructive" disabled={pending}
              onClick={(e) => {
                e.preventDefault(); // stay open until we know the result
                startTransition(async () => {
                  const res = await action();
                  if (res.ok) {
                    toast.success(res.message);
                    setOpen(false);
                  } else {
                    setError(res.error);
                  }
                });
              }}>
              {pending ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Up/down buttons for ordering a list. */
function MoveButtonsInner({
  name, action, first, last,
}: { name: string; action: (direction: 'up' | 'down') => Promise<ActionResult>; first: boolean; last: boolean }) {
  const [pending, startTransition] = useTransition();
  const go = (d: 'up' | 'down') => startTransition(async () => {
    const res = await action(d);
    if (!res.ok) toast.error(res.error);
  });
  return (
    <>
      <Button variant="ghost" size="icon-sm" disabled={pending || first} aria-label={`Move ${name} up`} onClick={() => go('up')}>
        <ArrowUp aria-hidden />
      </Button>
      <Button variant="ghost" size="icon-sm" disabled={pending || last} aria-label={`Move ${name} down`} onClick={() => go('down')}>
        <ArrowDown aria-hidden />
      </Button>
    </>
  );
}

export function ArchiveButton({ permission = 'setup.manage', ...props }: React.ComponentProps<typeof ArchiveButtonInner> & Gate) {
  return useCan(permission) ? <ArchiveButtonInner {...props} /> : null;
}

export function DeleteButton({ permission = 'setup.manage', ...props }: React.ComponentProps<typeof DeleteButtonInner> & Gate) {
  return useCan(permission) ? <DeleteButtonInner {...props} /> : null;
}

export function MoveButtons({ permission = 'setup.manage', ...props }: React.ComponentProps<typeof MoveButtonsInner> & Gate) {
  return useCan(permission) ? <MoveButtonsInner {...props} /> : null;
}

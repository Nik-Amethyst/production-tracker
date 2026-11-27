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

// Each control below renders only for a role with setup.manage (ADR-30); the actions check again.

/** Archive or restore in one click; failures come back as a toast. */
function ArchiveButtonInner({
  name, active, action,
}: { name: string; active: boolean; action: (active: boolean) => Promise<ActionResult> }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="ghost" size="sm" disabled={pending} aria-label={`${active ? 'Archive' : 'Restore'} ${name}`}
      onClick={() => startTransition(async () => {
        const res = await action(!active);
        if (res.ok) toast.success(res.message);
        else toast.error(res.error);
      })}>
      {active ? 'Archive' : 'Restore'}
    </Button>
  );
}

/** Delete after a confirmation. A refusal (IN_USE) stays in the dialog so the reason is read, not missed. */
function DeleteButtonInner({
  name, noun, action,
}: { name: string; noun: string; action: () => Promise<ActionResult> }) {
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
            This permanently deletes the {noun}. It only works if nothing refers to it; otherwise archive it instead.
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

export function ArchiveButton(props: React.ComponentProps<typeof ArchiveButtonInner>) {
  return useCan('setup.manage') ? <ArchiveButtonInner {...props} /> : null;
}

export function DeleteButton(props: React.ComponentProps<typeof DeleteButtonInner>) {
  return useCan('setup.manage') ? <DeleteButtonInner {...props} /> : null;
}

export function MoveButtons(props: React.ComponentProps<typeof MoveButtonsInner>) {
  return useCan('setup.manage') ? <MoveButtonsInner {...props} /> : null;
}

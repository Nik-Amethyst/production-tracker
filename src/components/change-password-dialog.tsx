'use client';

import { useId, useState, useTransition } from 'react';
import { KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { changePasswordAction } from '@/app/login/actions';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Change your own password (ADR-31). Your other browsers are signed out; this one stays. */
export function ChangePasswordDialog({ minLength }: { minLength: number }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setKey((k) => k + 1); }}>
      <DialogTrigger title="Change password" aria-label="Change password"
        className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">
        <KeyRound aria-hidden className="size-4" />
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>Your other signed-in browsers will be signed out.</DialogDescription>
        </DialogHeader>
        <PasswordForm key={key} minLength={minLength} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PasswordForm({ minLength, onDone }: { minLength: number; onDone: () => void }) {
  const uid = useId();
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const aria = (f: string) => (error?.field === f ? { 'aria-invalid': true, 'aria-describedby': `${uid}-${f}-err` } : {});
  const msg = (f: string) => error?.field === f && <p id={`${uid}-${f}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>;
  return (
    <form noValidate className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      const d = new FormData(e.currentTarget);
      const current = String(d.get('current') ?? '');
      const next = String(d.get('next') ?? '');
      if (next !== String(d.get('confirm') ?? '')) {
        setError({ field: 'confirm', message: 'The new passwords do not match.' });
        return;
      }
      startTransition(async () => {
        const r = await changePasswordAction(current, next);
        if (r.ok) {
          toast.success('Password changed');
          onDone();
          return;
        }
        setError({ field: r.field, message: r.error });
      });
    }}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-current`}>Current password</Label>
        <Input id={`${uid}-current`} name="current" type="password" autoComplete="current-password" {...aria('current')} />
        {msg('current')}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-next`}>New password <span className="font-normal text-muted-foreground">(at least {minLength} characters)</span></Label>
        <Input id={`${uid}-next`} name="next" type="password" autoComplete="new-password" {...aria('next')} />
        {msg('next')}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-confirm`}>Repeat new password</Label>
        <Input id={`${uid}-confirm`} name="confirm" type="password" autoComplete="new-password" {...aria('confirm')} />
        {msg('confirm')}
      </div>
      {error && !error.field && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{error.message}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Change password'}</Button>
      </DialogFooter>
    </form>
  );
}

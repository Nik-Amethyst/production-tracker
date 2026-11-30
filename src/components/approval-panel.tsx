'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import { recordApprovalAction } from '@/app/actions';
import { decideApprovalAction } from '@/app/(portal)/portal/actions';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/components/permissions';

type Decision = 'approve' | 'changes';

/**
 * ADR-43: an order whose step waits for the customer's approval. The customer approves, or asks for
 * changes with a reason (the step is done again). Staff record an answer that came by email or
 * phone, with a note saying how. The version is the one shown, so a stale page is refused.
 */
export function ApprovalPanel({ order, stepName, mode, item }: {
  order: { id: number; code: string; version: number }; stepName: string; mode: 'customer' | 'staff';
  /** On a customer order's page: which item this is, e.g. "Item 1 · Cranial plate × 1". */
  item?: string;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState<Decision | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const customer = mode === 'customer';
  // Staff record an answer only with order rights (planners, admins); the portal has no staff rights.
  const mayRecord = useCan('orders.manage');
  const mayAct = customer || mayRecord;

  function send(decision: Decision) {
    setError(null);
    startTransition(async () => {
      const r = customer
        ? await decideApprovalAction(order.code, order.version, decision, text)
        : await recordApprovalAction(order.id, order.version, decision, text);
      if (r.ok) {
        toast.success(r.message);
        setOpen(null);
        setText('');
        router.refresh();
        return;
      }
      setError(r.error);
      if ('stale' in r && r.stale) router.refresh();
    });
  }

  // The customer approves in one press; a staff record and any change request need words.
  const needsText = (d: Decision) => d === 'changes' || !customer;
  const label = (d: Decision) => d === 'changes'
    ? (customer ? 'What should change?' : 'What did the customer ask to change?')
    : 'How did the customer approve?';
  const placeholder = (d: Decision) => d === 'changes'
    ? 'e.g. Move the screw holes 2 mm medially'
    : 'e.g. Email from Dr. Mali, 30 Nov';

  return (
    <section aria-labelledby={`${id}-title`} data-testid="approval-panel"
      className="grid gap-3 rounded-lg border-2 border-primary/50 bg-card p-4">
      <div>
        <h2 id={`${id}-title`} className="text-base font-semibold">
          {customer ? `Your approval is needed: ${stepName}` : `Waiting for the customer to approve ${stepName}`}
        </h2>
        {item && <p className="font-medium">{item} <span className="font-normal text-muted-foreground tabular-nums">({order.code})</span></p>}
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">
          {customer
            ? `${stepName} is done for ${order.code}. Approve it and manufacturing goes ahead, or ask for changes and the team does ${stepName} again.`
            : `${stepName} is done; the order moves on when the customer approves in their portal. If they answered by email or phone, record it here.`}
        </p>
      </div>

      {!mayAct ? (
        <p className="text-[0.8125rem]">A planner or admin can record the customer&apos;s answer.</p>
      ) : open === null ? (
        <div className="flex flex-wrap gap-2">
          {customer ? (
            <Button disabled={pending} onClick={() => send('approve')} className="min-h-11"
              aria-label={item ? `Approve ${stepName} for ${order.code}` : undefined}>
              <Check aria-hidden />{pending ? 'Approving…' : `Approve ${stepName}`}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => { setOpen('approve'); setError(null); }} className="min-h-11">
              <Check aria-hidden />Record approval
            </Button>
          )}
          <Button variant="outline" onClick={() => { setOpen('changes'); setError(null); }} className="min-h-11"
            aria-label={item ? `${customer ? 'Ask for changes' : 'Record changes requested'} for ${order.code}` : undefined}>
            <MessageSquareText aria-hidden />{customer ? 'Ask for changes' : 'Record changes requested'}
          </Button>
        </div>
      ) : needsText(open) && (
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); send(open); }}>
          <Label htmlFor={`${id}-text`}>{label(open)}</Label>
          <Textarea id={`${id}-text`} value={text} maxLength={500} placeholder={placeholder(open)} autoFocus
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined}
            onChange={(e) => setText(e.currentTarget.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending} className="min-h-11">
              {pending ? 'Sending…' : open === 'changes' ? (customer ? 'Send changes' : 'Record changes') : 'Record approval'}
            </Button>
            <Button type="button" variant="ghost" disabled={pending} className="min-h-11"
              onClick={() => { setOpen(null); setText(''); setError(null); }}>
              Back
            </Button>
          </div>
        </form>
      )}
      {error && <p id={`${id}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error}</p>}
    </section>
  );
}

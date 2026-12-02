'use client';

import { useState, useTransition } from 'react';
import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { resetDemoAction } from '@/app/actions';
import { DATASET_OPTIONS, DEFAULT_DATASET, type DatasetKey } from '@/seed/dataset-options';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

/** Reset demo data (admin): pick which demo data set to load (ADR-51), then replace everything with it. */
export function ResetDemoButton() {
  const [open, setOpen] = useState(false);
  const [dataset, setDataset] = useState<DatasetKey>(DEFAULT_DATASET);
  const [pending, startTransition] = useTransition();

  function reset() {
    startTransition(async () => {
      const res = await resetDemoAction(dataset);
      if (res.ok) {
        toast.success(res.message);
        setOpen(false);
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setDataset(DEFAULT_DATASET); }}>
      <AlertDialogTrigger
        render={<Button variant="ghost" size="sm" className="-ml-1 text-muted-foreground" />}
      >
        <RotateCcw aria-hidden />
        Reset demo data
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset demo data?</AlertDialogTitle>
          <AlertDialogDescription>
            Every order, stock movement and event is replaced with a fresh 12-day demo history.
            This affects everyone using this instance.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <fieldset className="grid gap-2" disabled={pending}>
          <legend className="mb-2 text-sm font-medium">Demo data</legend>
          {DATASET_OPTIONS.map((o) => (
            <label
              key={o.key}
              className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted/50"
            >
              <input
                type="radio"
                name="dataset"
                value={o.key}
                checked={dataset === o.key}
                onChange={() => setDataset(o.key)}
                aria-describedby={`dataset-${o.key}-description`}
                className="mt-0.5 accent-primary"
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{o.label}</span>
                <span id={`dataset-${o.key}-description`} className="text-muted-foreground">{o.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep current data</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={reset} disabled={pending}>
            {pending ? 'Resetting…' : 'Reset'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

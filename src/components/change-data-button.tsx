'use client';

import { useState, useTransition } from 'react';
import { Database } from 'lucide-react';
import { toast } from 'sonner';
import { openWorkspaceAction, resetDemoAction } from '@/app/actions';
import { DATASET_OPTIONS, type DatasetKey } from '@/seed/dataset-options';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export type WorkspaceInfo = { key: 'workspace-1' | 'workspace-2' | 'workspace-3'; label: string; summary: { products: number; orders: number } | null };
type Choice = { kind: 'dataset'; key: DatasetKey } | { kind: 'workspace'; key: WorkspaceInfo['key'] };

const option = 'flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted/50';

function workspaceText(w: WorkspaceInfo): string {
  if (!w.summary) return 'Not used yet: an empty factory to set up from scratch.';
  const { products, orders } = w.summary;
  if (products === 0 && orders === 0) return 'No products or orders yet. Kept as you left it.';
  return `${products} ${products === 1 ? 'product' : 'products'}, ${orders} ${orders === 1 ? 'order' : 'orders'}. Kept as you left it.`;
}

/**
 * Change demo data (admin, ADR-51 and ADR-53): load a demo data set into the demo copy, replacing
 * it, or open one of three workspaces that start empty and keep their data between switches.
 */
export function ChangeDataButton({ open: openKey, dataset, workspaces, workspacesAvailable }: {
  open: 'demo' | WorkspaceInfo['key']; dataset: DatasetKey | null; workspaces: WorkspaceInfo[]; workspacesAvailable: boolean;
}) {
  const current: Choice = openKey === 'demo'
    ? { kind: 'dataset', key: dataset ?? DATASET_OPTIONS[0].key }
    : { kind: 'workspace', key: openKey };
  const [show, setShow] = useState(false);
  const [choice, setChoice] = useState<Choice>(current);
  const [empty, setEmpty] = useState(false);
  const [pending, startTransition] = useTransition();
  const isOpenNow = (c: Choice) => (c.kind === 'dataset' ? openKey === 'demo' && dataset === c.key : openKey === c.key);
  const chosen = choice.kind === 'workspace' ? workspaces.find((w) => w.key === choice.key) : undefined;

  function go() {
    startTransition(async () => {
      const res = choice.kind === 'dataset' ? await resetDemoAction(choice.key) : await openWorkspaceAction(choice.key, empty);
      if (res.ok) {
        toast.success(res.message);
        setShow(false);
      } else {
        toast.error(res.error);
      }
    });
  }

  const action = choice.kind === 'dataset'
    ? (isOpenNow(choice) ? 'Reload' : 'Load')
    : empty ? 'Empty and open' : isOpenNow(choice) ? 'Stay here' : 'Open';

  return (
    <AlertDialog open={show} onOpenChange={(o) => { setShow(o); if (o) { setChoice(current); setEmpty(false); } }}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="-ml-1 text-muted-foreground" />}>
        <Database aria-hidden />
        Change demo data
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Change demo data</AlertDialogTitle>
          <AlertDialogDescription>
            Load a ready-made factory, or open a workspace to build your own. This changes what everyone using this
            instance sees.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <fieldset className="grid gap-2" disabled={pending}>
          <legend className="mb-1 text-sm font-medium">Demo data</legend>
          <p className="mb-1 text-xs text-muted-foreground">A fresh 12-day history. Loading one replaces the previous demo data; workspaces are kept.</p>
          <div className="grid gap-2 sm:grid-cols-2">
          {DATASET_OPTIONS.map((o) => (
            <label key={o.key} className={option}>
              <input type="radio" name="data" value={`dataset:${o.key}`} className="mt-0.5 accent-primary"
                checked={choice.kind === 'dataset' && choice.key === o.key}
                onChange={() => setChoice({ kind: 'dataset', key: o.key })}
                aria-describedby={`dataset-${o.key}-description`} />
              <span className="grid gap-0.5">
                <span className="font-medium">{o.label}{isOpenNow({ kind: 'dataset', key: o.key }) && <span className="font-normal text-muted-foreground"> · open now</span>}</span>
                <span id={`dataset-${o.key}-description`} className="text-muted-foreground">{o.description}</span>
              </span>
            </label>
          ))}
          </div>
        </fieldset>
        {workspacesAvailable && (
          <fieldset className="grid gap-2" disabled={pending}>
            <legend className="mb-1 text-sm font-medium">Your workspaces</legend>
            <p className="mb-1 text-xs text-muted-foreground">Start from an empty factory. Each keeps its data when you switch away.</p>
            <div className="grid gap-2 sm:grid-cols-3">
            {workspaces.map((w) => (
              <label key={w.key} className={option}>
                <input type="radio" name="data" value={`workspace:${w.key}`} className="mt-0.5 accent-primary"
                  checked={choice.kind === 'workspace' && choice.key === w.key}
                  onChange={() => { setChoice({ kind: 'workspace', key: w.key }); setEmpty(false); }}
                  aria-describedby={`${w.key}-description`} />
                <span className="grid gap-0.5">
                  <span className="font-medium">{w.label}{openKey === w.key && <span className="font-normal text-muted-foreground"> · open now</span>}</span>
                  <span id={`${w.key}-description`} className="text-muted-foreground">{workspaceText(w)}</span>
                </span>
              </label>
            ))}
            </div>
            {chosen?.summary && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.currentTarget.checked)} className="size-4 accent-primary" />
                Empty {chosen.label} first (deletes everything in it)
              </label>
            )}
          </fieldset>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Back</AlertDialogCancel>
          <AlertDialogAction variant={choice.kind === 'dataset' || empty ? 'destructive' : 'default'} onClick={go}
            disabled={pending || action === 'Stay here'}>
            {pending ? 'Working…' : action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

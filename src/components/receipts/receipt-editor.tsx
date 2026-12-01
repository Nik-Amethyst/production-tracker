'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { cancelReceiptAction, postReceiptAction, previewLinesAction, saveReceiptAction } from '@/app/(app)/receipts/actions';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatDate, formatQty } from '@/shared/format';

export type MaterialOption = {
  id: number; label: string; unit: string; uomId: number; uoms: { id: number; code: string }[];
  /** Each lot needs an expiry date (ADR-35). */
  hasExpiry?: boolean;
  /** ADR-47: every line needs a lot; every unit needs a serial. */
  hasLot?: boolean;
  hasSerial?: boolean;
};
export type DraftValue = {
  supplier: string; supplierRef: string; receivedDate: string; note: string;
  lines: { resourceId: number; quantity: number; uomId: number; lot: string; expiresOn?: string | null; serials?: string }[];
};

type Line = { key: number; resourceId: string; qty: string; uomId: string; lot: string; expiresOn: string; serials: string };

const selectClass = 'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';
const th = 'px-3 py-2 text-left font-normal';
/** Below `sm` each line stacks as a card: the column headers hide and every cell shows its own label. */
const td = 'px-3 py-2 max-sm:p-0';
function CellLabel({ children }: { children: string }) {
  return <span aria-hidden className="mb-1 block text-xs text-muted-foreground sm:hidden">{children}</span>;
}

/**
 * The draft receipt editor. Edits stay in local state until Save or Post, which write the whole
 * receipt against the version this editor loaded with; the page remounts it (key = version) after
 * a refresh. "Adds to stock" beside each line comes from the server's `convert`, so the preview
 * always follows the same rule as posting. A lot or serial numbers left blank are made up when
 * the receipt is posted.
 */
export function ReceiptEditor({
  id, code, version: loadedVersion, initial, materials,
}: { id: number; code: string; version: number; initial: DraftValue; materials: MaterialOption[] }) {
  const router = useRouter();
  const uid = useId();
  const counter = useRef(0);
  const [version, setVersion] = useState(loadedVersion);
  const [supplier, setSupplier] = useState(initial.supplier);
  const [supplierRef, setSupplierRef] = useState(initial.supplierRef);
  const [receivedDate, setReceivedDate] = useState(initial.receivedDate);
  const [note, setNote] = useState(initial.note);
  const [lines, setLines] = useState<Line[]>(() => initial.lines.map((l) => ({
    key: ++counter.current, resourceId: String(l.resourceId), qty: String(l.quantity), uomId: String(l.uomId), lot: l.lot,
    expiresOn: l.expiresOn ?? '', serials: l.serials ?? '',
  })));
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirmPost, setConfirmPost] = useState(false);
  const [holdLots, setHoldLots] = useState(false);
  const [preview, setPreview] = useState<{ sig: string; stock: (number | null)[] } | null>(null);

  const material = (rid: string) => materials.find((m) => String(m.id) === rid);
  const sig = JSON.stringify(lines.map((l) => [l.resourceId, l.uomId, l.qty]));
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const stock = await previewLinesAction(lines.map((l) => ({ resourceId: l.resourceId, uomId: l.uomId, quantity: l.qty })));
      if (live) setPreview({ sig, stock });
    }, 150);
    return () => { live = false; clearTimeout(t); };
    // `lines` is captured through `sig`, which changes exactly when the previewed fields do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const stockOf = (i: number): number | null | undefined => (preview?.sig === sig ? preview.stock[i] : undefined);

  const patch = (key: number, f: (l: Line) => Line) => setLines((all) => all.map((l) => (l.key === key ? f(l) : l)));
  const body = () => ({
    supplier, supplierRef, receivedDate, note,
    lines: lines.map((l) => ({
      resourceId: l.resourceId, quantity: l.qty, uomId: l.uomId, lot: l.lot,
      // Only a material with expiry sends its date (ADR-35).
      expiresOn: material(l.resourceId)?.hasExpiry ? l.expiresOn : '',
      // ADR-47: only a material with serial numbers sends them.
      serials: material(l.resourceId)?.hasSerial ? l.serials : '',
    })),
  });

  function finish(res: Awaited<ReturnType<typeof saveReceiptAction>>, done: () => void) {
    if (res.ok) {
      toast.success(res.message);
      done();
      router.refresh();
      return;
    }
    if (res.stale) {
      toast.error(res.error);
      setConfirmPost(false);
      router.refresh();
      return;
    }
    setConfirmPost(false);
    if (res.saved) setVersion((v) => v + 1); // the edits were saved before the post failed
    setError({ field: res.field, message: res.error });
  }

  /** A line whose unit was archived or lost its conversion since the draft was saved. */
  const unavailable = lines.findIndex((l) => {
    const m = material(l.resourceId);
    return !!m && l.uomId !== '' && !m.uoms.some((u) => String(u.id) === l.uomId);
  });
  const blocked = () => {
    if (unavailable < 0) return false;
    const m = material(lines[unavailable].resourceId)!;
    setError({ field: 'uomId', message: `Choose a unit for ${m.label} on line ${unavailable + 1}` });
    setConfirmPost(false);
    return true;
  };

  const save = () => { setError(null); if (blocked()) return; startTransition(async () => finish(await saveReceiptAction(id, version, body()), () => {})); };
  const post = () => { setError(null); if (blocked()) return; startTransition(async () => finish(await postReceiptAction(id, version, { ...body(), holdForInspection: holdLots }), () => setConfirmPost(false))); };
  const cancel = () => startTransition(async () => finish(await cancelReceiptAction(id, version), () => {}));

  const headerErr = (f: string) => (error?.field === f ? error.message : undefined);
  const hdr = (f: string) => (error?.field === f ? { 'aria-invalid': true as const, 'aria-describedby': `${uid}-${f}-error` } : {});
  const lineFields = ['resourceId', 'quantity', 'uomId', 'lot', 'expiresOn', 'serials', 'lines'];
  const lineError = error && (!error.field || lineFields.includes(error.field)) ? error.message : null;

  const changes = lines.map((l, i) => ({ l, m: material(l.resourceId), stock: stockOf(i) }));

  return (
    <div className="grid max-w-4xl gap-8">
      <section aria-labelledby={`${uid}-details`} className="grid gap-3">
        <h2 id={`${uid}-details`} className="text-base font-semibold">Details</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${uid}-supplier`}>Supplier</Label>
            <Input id={`${uid}-supplier`} value={supplier} maxLength={80} autoComplete="off" {...hdr('supplier')}
              onChange={(e) => setSupplier(e.currentTarget.value)} />
            {headerErr('supplier') && <p id={`${uid}-supplier-error`} className="text-[0.8125rem] text-destructive">{headerErr('supplier')}</p>}
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${uid}-ref`}>Supplier reference <span className="font-normal text-muted-foreground">optional</span></Label>
            <Input id={`${uid}-ref`} value={supplierRef} maxLength={40} autoComplete="off" {...hdr('supplierRef')}
              onChange={(e) => setSupplierRef(e.currentTarget.value)} />
            {headerErr('supplierRef') && <p id={`${uid}-supplierRef-error`} className="text-[0.8125rem] text-destructive">{headerErr('supplierRef')}</p>}
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${uid}-date`}>Date received</Label>
            <Input id={`${uid}-date`} type="date" value={receivedDate} {...hdr('receivedDate')}
              onChange={(e) => setReceivedDate(e.currentTarget.value)} />
            {headerErr('receivedDate') && <p id={`${uid}-receivedDate-error`} className="text-[0.8125rem] text-destructive">{headerErr('receivedDate')}</p>}
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${uid}-note`}>Note <span className="font-normal text-muted-foreground">optional</span></Label>
          <Textarea id={`${uid}-note`} rows={2} value={note} {...hdr('note')} onChange={(e) => setNote(e.currentTarget.value)} />
          {headerErr('note') && <p id={`${uid}-note-error`} className="text-[0.8125rem] text-destructive">{headerErr('note')}</p>}
        </div>
      </section>

      <section aria-labelledby={`${uid}-lines`} className="grid gap-3">
        <h2 id={`${uid}-lines`} className="text-base font-semibold">Lines</h2>
        <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
          <table aria-label="Receipt lines" className="w-full text-sm max-sm:block sm:min-w-[52rem]">
            <thead className="border-b border-border text-xs text-muted-foreground max-sm:hidden">
              <tr>
                <th scope="col" className={th}>Material</th>
                <th scope="col" className={th}>Quantity</th>
                <th scope="col" className={th}>Unit</th>
                <th scope="col" className={th}>Lot</th>
                <th scope="col" className={th}>Expiry date</th>
                <th scope="col" className={`${th} text-right`}>Adds to stock</th>
                <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {lines.length === 0 && (
                <tr className="max-sm:block"><td colSpan={7} className="px-3 py-4 text-muted-foreground max-sm:block">No lines yet. Add a material.</td></tr>
              )}
              {lines.map((l, i) => {
                const n = i + 1;
                const m = material(l.resourceId);
                const stock = stockOf(i);
                return (
                  <tr key={l.key} aria-label={`Line ${n}`} className="border-b border-border align-top last:border-0 max-sm:grid max-sm:grid-cols-2 max-sm:gap-3 max-sm:p-3">
                    <td className={`${td} max-sm:col-span-2`}>
                      <CellLabel>Material</CellLabel>
                      <select aria-label={`Line ${n} material`} className={selectClass} value={l.resourceId}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          const next = material(v);
                          patch(l.key, (x) => ({ ...x, resourceId: v, uomId: next ? String(next.uomId) : '' }));
                        }}>
                        <option value="" disabled>Choose a material…</option>
                        {materials.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
                    </td>
                    <td className={td}>
                      <CellLabel>Quantity</CellLabel>
                      <input aria-label={`Line ${n} quantity`} type="number" inputMode="decimal" min={0} step="any" value={l.qty}
                        className="h-8 w-full rounded-lg sm:w-24 border border-input bg-transparent px-2 text-right text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        onChange={(e) => { const v = e.currentTarget.value; patch(l.key, (x) => ({ ...x, qty: v })); }} />
                    </td>
                    <td className={td}>
                      <CellLabel>Unit</CellLabel>
                      <select aria-label={`Line ${n} unit`} className={`${selectClass} sm:w-28`} value={l.uomId} disabled={!m}
                        aria-invalid={i === unavailable && error?.field === 'uomId' ? true : undefined}
                        onChange={(e) => { const v = e.currentTarget.value; patch(l.key, (x) => ({ ...x, uomId: v })); }}>
                        {!m && <option value="">–</option>}
                        {m && l.uomId !== '' && !m.uoms.some((u) => String(u.id) === l.uomId) && (
                          <option value={l.uomId} disabled>(unavailable)</option>
                        )}
                        {m?.uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                      </select>
                    </td>
                    <td className={`${td} max-sm:col-span-2`}>
                      <CellLabel>Lot</CellLabel>
                      <input aria-label={`Line ${n} lot`} value={l.lot} maxLength={40} autoComplete="off"
                        placeholder={m?.hasLot || m?.hasExpiry ? 'Auto if blank' : 'Optional'}
                        className="h-8 w-full rounded-lg sm:w-36 border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        onChange={(e) => { const v = e.currentTarget.value; patch(l.key, (x) => ({ ...x, lot: v })); }} />
                      {m?.hasSerial && (
                        <label className="mt-1.5 grid gap-1 text-[0.8125rem] text-muted-foreground">
                          Serial numbers, one per unit
                          <textarea aria-label={`Line ${n} serial numbers`} value={l.serials} rows={3}
                            placeholder="Leave blank to number them automatically"
                            className="w-full rounded-lg border border-input bg-transparent px-2 py-1 font-mono text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-56"
                            onChange={(e) => { const v = e.currentTarget.value; patch(l.key, (x) => ({ ...x, serials: v })); }} />
                          <span>
                            {l.serials.trim() ? `${l.serials.split(/[\n,]+/).filter((s) => s.trim()).length} entered` : 'Numbered when posted'}
                          </span>
                        </label>
                      )}
                    </td>
                    <td className={td}>
                      <CellLabel>Expiry date</CellLabel>
                      {m?.hasExpiry ? (
                        <input aria-label={`Line ${n} expiry date`} type="date" value={l.expiresOn} required
                          min={receivedDate || undefined}
                          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-40"
                          onChange={(e) => { const v = e.currentTarget.value; patch(l.key, (x) => ({ ...x, expiresOn: v })); }} />
                      ) : <span className="block py-1.5 text-muted-foreground" title="This material has no expiry date">–</span>}
                    </td>
                    <td title="The quantity converted to the unit the material is kept in" aria-label={`Line ${n} adds to stock`}
                      className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums max-sm:self-center max-sm:p-0 max-sm:text-left">
                      <CellLabel>Adds to stock</CellLabel>
                      <span data-testid="stock-preview">
                        {!m || stock === undefined ? <span className="text-muted-foreground">…</span>
                          : stock === null ? <span className="text-muted-foreground">–</span>
                          : formatQty(stock, m.unit)}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 max-sm:self-end max-sm:justify-self-end max-sm:p-0">
                      <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive"
                        aria-label={`Remove line ${n}`} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}>
                        <Trash2 aria-hidden />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div>
          <Button type="button" variant="outline" size="sm"
            onClick={() => setLines((all) => [...all, { key: ++counter.current, resourceId: '', qty: '1', uomId: '', lot: '', expiresOn: '', serials: '' }])}>
            <Plus aria-hidden />Add line
          </Button>
        </div>
        {lineError && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{lineError}</p>}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={save}>{pending ? 'Working…' : 'Save'}</Button>

        <AlertDialog open={confirmPost} onOpenChange={setConfirmPost}>
          <AlertDialogTrigger render={<Button disabled={pending} />} aria-label={`Post receipt ${code}`}>Post receipt</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{`Post ${code}?`}</AlertDialogTitle>
              <AlertDialogDescription>Stock changes once posted, and the receipt can no longer be edited.</AlertDialogDescription>
            </AlertDialogHeader>
            <ul aria-label="Stock changes" className="grid gap-1 rounded-md bg-muted px-3 py-2 tabular-nums">
              {changes.length === 0 && <li className="text-muted-foreground">No lines to post.</li>}
              {changes.map(({ l, m, stock }) => (
                <li key={l.key}>
                  {m ? `${m.label}: ` : ''}
                  {m && stock !== undefined && stock !== null ? `+${formatQty(stock, m.unit)}` : 'cannot be converted'}
                  {l.lot.trim() ? <span className="text-muted-foreground"> · lot {l.lot.trim()}</span>
                    : (m?.hasLot || m?.hasExpiry || holdLots) && <span className="text-muted-foreground"> · new lot number</span>}
                  {m?.hasSerial && !l.serials.trim() && <span className="text-muted-foreground"> · new serial numbers</span>}
                  {m?.hasExpiry && l.expiresOn && <span className="text-muted-foreground"> · expires {formatDate(l.expiresOn)}</span>}
                </li>
              ))}
            </ul>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={holdLots} onChange={(e) => setHoldLots(e.currentTarget.checked)}
                className="mt-0.5 size-4 accent-primary" />
              <span>
                Hold these lots until incoming inspection
                <span className="block text-[0.8125rem] text-muted-foreground">
                  The stock is booked but not available; release each lot on its page once it passes.
                </span>
              </span>
            </label>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Keep editing</AlertDialogCancel>
              <AlertDialogAction onClick={(e) => { e.preventDefault(); post(); }} disabled={pending}>
                {pending ? 'Posting…' : 'Post receipt'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="outline" disabled={pending} />} aria-label={`Cancel receipt ${code}`}>Cancel receipt</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{`Cancel ${code}?`}</AlertDialogTitle>
              <AlertDialogDescription>The draft is kept for the record but can no longer be edited or posted.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Keep receipt</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={cancel} disabled={pending}>Cancel receipt</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

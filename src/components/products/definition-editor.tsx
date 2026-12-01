'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { saveDefinitionAction } from '@/app/(app)/setup/products/actions';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

/** `label` is what the picker shows (it may say "(archived)"); `name` is the plain name messages use. */
export type EditorOption = { id: number; label: string; name?: string; unit?: string };
export type EditorDefinition = {
  operations: { stationId: number; instructions: string; resources: { resourceId: number; quantityPerUnit: number }[] }[];
  /** `operationIndex` is the 0-based position of the operation that consumes the material. */
  bom: { resourceId: number; quantityPerUnit: number; operationIndex: number }[];
  /** ADR-35: a finished device expires this long after it finished; null = no expiry date. */
  shelfLife: { amount: number; unit: 'DAY' | 'MONTH' | 'YEAR' } | null;
  /** ADR-36, ADR-47: how finished devices are numbered: a lot per order, a serial per unit, both or neither. */
  hasLot: boolean;
  hasSerial: boolean;
};

type Line = { key: number; resourceId: string; qty: string };
type Op = { key: number; stationId: string; instructions: string; resources: Line[] };
type Bom = { key: number; resourceId: string; qty: string; opKey: number | null };

const selectClass = 'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';
const qtyClass = 'h-8 w-24 rounded-lg border border-input bg-transparent px-2 text-right text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

function Select({ label, value, onChange, options, blank }: {
    label: string; value: string; onChange: (v: string) => void; options: EditorOption[]; blank: string;
  }) {
  return (
    <select aria-label={label} className={selectClass} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      <option value="">{blank}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

/**
 * The SOP + BOM editor. All edits stay in local state until Save, which writes the whole definition
 * against the revision this editor loaded with. The page remounts it (key = revision) after a refresh.
 */
export function DefinitionEditor({
  productId, code, revision, initial, stations, equipment, materials,
}: {
  productId: number; code: string; revision: number; initial: EditorDefinition;
  stations: EditorOption[]; equipment: EditorOption[]; materials: EditorOption[];
}) {
  const router = useRouter();
  const uid = useId();
  const counter = useRef(0);
  const nextKey = () => ++counter.current;
  const [ops, setOps] = useState<Op[]>(() => initial.operations.map((o) => ({
    key: nextKey(), stationId: String(o.stationId), instructions: o.instructions,
    resources: o.resources.map((r) => ({ key: nextKey(), resourceId: String(r.resourceId), qty: String(r.quantityPerUnit) })),
  })));
  const [bom, setBom] = useState<Bom[]>(() => initial.bom.map((b) => ({
    key: nextKey(), resourceId: String(b.resourceId), qty: String(b.quantityPerUnit),
    opKey: ops[b.operationIndex]?.key ?? null,
  })));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [expires, setExpires] = useState(initial.shelfLife !== null);
  const [shelfAmount, setShelfAmount] = useState(String(initial.shelfLife?.amount ?? 6));
  const [shelfUnit, setShelfUnit] = useState<string>(initial.shelfLife?.unit ?? 'MONTH');
  const [hasLot, setHasLot] = useState(initial.hasLot);
  const [hasSerial, setHasSerial] = useState(initial.hasSerial);

  const patchOp = (key: number, f: (o: Op) => Op) => setOps((all) => all.map((o) => (o.key === key ? f(o) : o)));
  const move = (i: number, d: -1 | 1) => setOps((all) => {
    const next = [...all];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    return next;
  });
  const stationName = (id: string) => stations.find((s) => String(s.id) === id)?.label;
  const unitOf = (list: EditorOption[], id: string) => list.find((o) => String(o.id) === id)?.unit;

  function save() {
    setError(null);
    // Catch unpicked choices here so the message names the line instead of "resource 0 not found".
    const labelOf = (list: EditorOption[], id: string) => { const o = list.find((x) => String(x.id) === id); return o?.name ?? o?.label; };
    for (const [i, o] of ops.entries()) {
      if (o.resources.some((r) => r.resourceId === '')) {
        return setError(`Operation ${i + 1}: choose a machine`);
      }
    }
    for (const [k, b] of bom.entries()) {
      if (b.resourceId === '') return setError(`BOM line ${k + 1}: choose a material`);
      if (b.opKey === null || !ops.some((o) => o.key === b.opKey)) {
        return setError(`Choose an operation for ${labelOf(materials, b.resourceId) ?? `BOM line ${k + 1}`}`);
      }
    }
    const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
    const definition = {
      operations: ops.map((o, i) => ({
        sequence: i + 1, stationId: Number(o.stationId), instructions: o.instructions,
        resources: o.resources.map((r) => ({ resourceId: Number(r.resourceId), quantityPerUnit: num(r.qty) })),
      })),
      bom: bom.map((b) => ({
        resourceId: Number(b.resourceId), quantityPerUnit: num(b.qty),
        operationSeq: ops.findIndex((o) => o.key === b.opKey) + 1,
      })),
      shelfLife: expires ? { amount: num(shelfAmount), unit: shelfUnit } : null,
      hasLot, hasSerial,
    };
    startTransition(async () => {
      const res = await saveDefinitionAction(productId, revision, definition);
      if (res.ok) {
        toast.success('Definition saved');
        router.push(`/setup/products/${encodeURIComponent(code)}`);
        router.refresh();
      } else if (res.stale) {
        toast.error(res.error);
        router.refresh(); // the page remounts this editor with the new revision's data
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="grid max-w-4xl gap-8">
      <section aria-labelledby={`${uid}-ops`} className="grid gap-3">
        <div>
          <h2 id={`${uid}-ops`} className="text-base font-semibold">Operations</h2>
          <p className="text-muted-foreground">Orders run these in order. A station can appear more than once.</p>
        </div>
        <ol className="grid gap-3">
          {ops.map((o, i) => {
            const n = i + 1;
            const here = bom.filter((b) => b.opKey === o.key && b.resourceId);
            return (
              <li key={o.key} aria-label={`Operation ${n}`} className="grid gap-3 rounded-lg border border-border bg-card p-3 sm:p-4">
                <div className="flex items-center gap-2">
                  <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium tabular-nums">{n}</span>
                  <h3 className="min-w-0 flex-1 truncate font-medium">{stationName(o.stationId) ?? 'Choose a station'}</h3>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={i === 0} aria-label={`Move operation ${n} up`} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={i === ops.length - 1} aria-label={`Move operation ${n} down`} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
                  <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Remove operation ${n}`}
                    onClick={() => { setOps((all) => all.filter((x) => x.key !== o.key)); setBom((all) => all.map((b) => (b.opKey === o.key ? { ...b, opKey: null } : b))); }}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="grid content-start gap-1.5">
                    <span className="text-[0.8125rem] text-muted-foreground">Station</span>
                    <Select label={`Operation ${n} station`} value={o.stationId} blank="Choose a station…" options={stations}
                      onChange={(v) => patchOp(o.key, (x) => ({ ...x, stationId: v }))} />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="text-[0.8125rem] text-muted-foreground">Instructions</span>
                    <Textarea aria-label={`Operation ${n} instructions`} rows={2} value={o.instructions}
                      onChange={(e) => { const v = e.currentTarget.value; patchOp(o.key, (x) => ({ ...x, instructions: v })); }} />
                  </label>
                </div>
                <div className="grid gap-2">
                  <p className="text-[0.8125rem] text-muted-foreground">Machines (per unit)</p>
                  {o.resources.map((r, j) => (
                    <div key={r.key} className="flex items-center gap-2">
                      <Select label={`Operation ${n} resource ${j + 1}`} value={r.resourceId} blank="Choose machine…" options={equipment}
                        onChange={(v) => patchOp(o.key, (x) => ({ ...x, resources: x.resources.map((l) => (l.key === r.key ? { ...l, resourceId: v } : l)) }))} />
                      <input aria-label={`Operation ${n} resource ${j + 1} quantity`} inputMode="decimal" className={qtyClass} value={r.qty}
                        onChange={(e) => { const v = e.currentTarget.value; patchOp(o.key, (x) => ({ ...x, resources: x.resources.map((l) => (l.key === r.key ? { ...l, qty: v } : l)) })); }} />
                      <span className="w-8 shrink-0 text-[0.8125rem] text-muted-foreground">{unitOf(equipment, r.resourceId)}</span>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove operation ${n} resource ${j + 1}`}
                        onClick={() => patchOp(o.key, (x) => ({ ...x, resources: x.resources.filter((l) => l.key !== r.key) }))}><Trash2 aria-hidden /></Button>
                    </div>
                  ))}
                  <div>
                    <Button type="button" variant="outline" size="sm" aria-label={`Add machine to operation ${n}`}
                      onClick={() => patchOp(o.key, (x) => ({ ...x, resources: [...x.resources, { key: nextKey(), resourceId: '', qty: '1' }] }))}>
                      <Plus aria-hidden />Add machine
                    </Button>
                  </div>
                </div>
                {here.length > 0 && (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    Materials here: {here.map((b) => materials.find((m) => String(m.id) === b.resourceId)?.label).filter(Boolean).join(', ')}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        {ops.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-center text-muted-foreground">No operations yet. A product needs at least one.</p>}
        <div>
          <Button type="button" variant="outline" onClick={() => setOps((all) => [...all, { key: nextKey(), stationId: '', instructions: '', resources: [] }])}>
            <Plus aria-hidden />Add operation
          </Button>
        </div>
      </section>

      <section aria-labelledby={`${uid}-bom`} className="grid gap-3">
        <div>
          <h2 id={`${uid}-bom`} className="text-base font-semibold">Bill of materials</h2>
          <p className="text-muted-foreground">Materials and components (other products, in whole units) one unit consumes, and the operation that uses them. A component not in stock is made by a sub-order.</p>
        </div>
        {bom.map((b, k) => (
          <div key={b.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-border bg-card p-3 md:grid-cols-[1fr_auto_1fr_auto] md:items-center md:border-0 md:bg-transparent md:p-0">
            <div className="col-span-2 md:col-span-1">
              <Select label={`BOM line ${k + 1} material`} value={b.resourceId} blank="Choose a material…" options={materials}
                onChange={(v) => setBom((all) => all.map((x) => (x.key === b.key ? { ...x, resourceId: v } : x)))} />
            </div>
            <div className="flex items-center gap-2">
              <input aria-label={`BOM line ${k + 1} quantity`} inputMode="decimal" className={qtyClass} value={b.qty}
                onChange={(e) => { const v = e.currentTarget.value; setBom((all) => all.map((x) => (x.key === b.key ? { ...x, qty: v } : x))); }} />
              <span className="w-8 shrink-0 text-[0.8125rem] text-muted-foreground">{unitOf(materials, b.resourceId)}</span>
            </div>
            <div className="col-span-2 md:col-span-1">
              <select aria-label={`BOM line ${k + 1} operation`} className={selectClass} value={b.opKey ?? ''}
                onChange={(e) => { const v = e.currentTarget.value; setBom((all) => all.map((x) => (x.key === b.key ? { ...x, opKey: v === '' ? null : Number(v) } : x))); }}>
                <option value="">Consumed at…</option>
                {ops.map((o, i) => <option key={o.key} value={o.key}>{`${i + 1} · ${stationName(o.stationId) ?? 'No station'}`}</option>)}
              </select>
            </div>
            <Button type="button" variant="ghost" size="icon-sm" className="col-start-2 row-start-2 md:col-start-auto md:row-start-auto" aria-label={`Remove BOM line ${k + 1}`}
              onClick={() => setBom((all) => all.filter((x) => x.key !== b.key))}><Trash2 aria-hidden /></Button>
          </div>
        ))}
        {bom.length === 0 && <p className="text-muted-foreground">No materials. Add one if this product consumes any.</p>}
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => setBom((all) => [...all, { key: nextKey(), resourceId: '', qty: '1', opKey: ops[0]?.key ?? null }])}>
            <Plus aria-hidden />Add material
          </Button>
        </div>
      </section>

      <section aria-labelledby={`${uid}-tracking`} className="grid gap-3">
        <h2 id={`${uid}-tracking`} className="text-base font-semibold">Traceability</h2>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={hasLot} onChange={(e) => setHasLot(e.currentTarget.checked)} className="size-4 accent-primary" />
          Has lot number
          <span className="text-muted-foreground">(one per order, given when it finishes)</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={hasSerial} onChange={(e) => setHasSerial(e.currentTarget.checked)} className="size-4 accent-primary" />
          Has serial number
          <span className="text-muted-foreground">(one per unit, given when it finishes)</span>
        </label>
      </section>

      <section aria-labelledby={`${uid}-expiry`} className="grid gap-3">
        <h2 id={`${uid}-expiry`} className="text-base font-semibold">Expiry</h2>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={expires} onChange={(e) => setExpires(e.currentTarget.checked)} className="size-4 accent-primary" />
          Has expiry date
          <span className="text-muted-foreground">(a finished order expires its shelf life after the day it finished)</span>
        </label>
        {expires && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${uid}-shelf`} className="font-medium">Shelf life</label>
            <input id={`${uid}-shelf`} type="number" inputMode="numeric" min={1} max={1000} step={1} value={shelfAmount}
              className={qtyClass} onChange={(e) => setShelfAmount(e.currentTarget.value)} />
            <select aria-label="Shelf life unit" className={cn(selectClass, 'w-32')} value={shelfUnit} onChange={(e) => setShelfUnit(e.currentTarget.value)}>
              <option value="DAY">days</option>
              <option value="MONTH">months</option>
              <option value="YEAR">years</option>
            </select>
          </div>
        )}
      </section>

      <div className={cn('sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 px-1 py-3 backdrop-blur')}>
        <Button type="button" disabled={pending} onClick={save}>{pending ? 'Saving…' : 'Save definition'}</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(`/setup/products/${encodeURIComponent(code)}`)}>Cancel</Button>
        {error && <p role="alert" className="min-w-0 flex-1 rounded-md bg-destructive/10 px-2.5 py-1.5 text-destructive">{error}</p>}
      </div>
    </div>
  );
}

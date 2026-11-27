'use client';

import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
  type TooltipPayloadEntry,
} from 'recharts';
import { formatQty } from '@/shared/format';

export type ConsumptionPoint = { day: string; label: string; quantity: number };

/*
 * One series per chart, so one hue (the same blue as the WIP chart's "in progress" step, validated
 * there; still not the #2D55C8 action accent). Small multiples repeat it: colour never encodes
 * the resource, the chart title does. Values are in the tooltip and the screen-reader table.
 */
const SERIES = '#3B5BA9';
const INK = '#1B2430';
const MUTED = '#5D6774';
const RULE = '#DEE2E7';
const SURFACE = '#FFFFFF';
/** Units counted in whole items (seed: packaging kits, sterilisation cycles): no 0.5 ticks. */
const INTEGER_UNITS = new Set(['kit', 'cycle']);

/** Daily consumption over a window: a line (small multiples) or bars (resource detail). */
export function ConsumptionChart({
  name, unit, points, variant, height = 120,
}: { name: string; unit: string; points: ConsumptionPoint[]; variant: 'line' | 'bar'; height?: number }) {
  const max = Math.max(0, ...points.map((p) => p.quantity));
  const axis = {
    tickLine: false, axisLine: { stroke: RULE }, tick: { fill: MUTED, fontSize: 12 },
  } as const;
  const common = { data: points, margin: { top: 8, right: 8, bottom: 0, left: 0 } };
  const parts = [
    <CartesianGrid key="g" vertical={false} stroke={RULE} strokeDasharray="2 3" />,
    <XAxis key="x" dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={28} />,
    <YAxis key="y" width={36} tickLine={false} axisLine={false} tick={{ fill: MUTED, fontSize: 12 }}
      allowDecimals={!INTEGER_UNITS.has(unit)} domain={[0, max > 0 ? 'auto' : 1]} tickCount={4} />,
    <Tooltip key="t" cursor={{ stroke: RULE }} isAnimationActive={false}
      content={(p: { active?: boolean; payload?: ReadonlyArray<TooltipPayloadEntry> }) => <Tip {...p} unit={unit} />} />,
  ];

  return (
    <div>
      <div aria-hidden inert style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {variant === 'line' ? (
            <LineChart {...common}>
              {parts}
              <Line dataKey="quantity" stroke={SERIES} strokeWidth={2} type="linear" isAnimationActive={false}
                dot={false} activeDot={{ r: 4, fill: SERIES, stroke: SURFACE, strokeWidth: 2 }} />
            </LineChart>
          ) : (
            <BarChart {...common} barCategoryGap="22%">
              {parts}
              <Bar dataKey="quantity" fill={SERIES} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Text alternative: the same numbers as a table, for screen readers. */}
      {/* sr-only on a <table> does not clip it (tables ignore the 1px width) and widens the page on phones. */}
      <div className="sr-only">
      <table>
        <caption>{name} consumed per day over the last {points.length} days, in {unit}.</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Consumed ({unit})</th></tr></thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.day}><th scope="row">{p.label}</th><td>{p.quantity}</td></tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function Tip({ active, payload, unit }: { active?: boolean; payload?: ReadonlyArray<TooltipPayloadEntry>; unit: string }) {
  const d = payload?.[0]?.payload as ConsumptionPoint | undefined;
  if (!active || !d) return null;
  return (
    <div className="grid gap-0.5 rounded-md border border-border bg-popover px-3 py-2 text-[0.8125rem] shadow-sm" style={{ color: INK }}>
      <div className="font-medium">{d.label}</div>
      <div className="tabular-nums"><span className="font-semibold">{formatQty(d.quantity, unit)}</span> <span className="text-muted-foreground">consumed</span></div>
    </div>
  );
}

'use client';

import {
  Bar, ComposedChart, Rectangle, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis,
  useXAxisScale, type BarShapeProps, type TooltipPayloadEntry,
} from 'recharts';

export type WipRow = {
  /** null: the station has no limit (ADR-34), so there is no tick. */
  stepId: number; stepName: string; capacity: number | null; waiting: number; inProgress: number; isBottleneck: boolean;
  /**
   * Done and waiting for the customer's approval (ADR-43). Not drawn as a bar: they hold no slot
   * and are not in the station's queue, so they are named under the step instead.
   */
  awaitingApproval?: number;
};

/*
 * Two parts of one whole per step, so one hue in two steps (validated with the dataviz
 * validate_palette script: lightness band, chroma >= 0.1, CVD ΔE ~20). Deliberately not the
 * #2D55C8 accent, which stays reserved for actions. The light step is under 3:1 on white, so
 * every value is also printed (tip label) and in the screen-reader table.
 */
const IN_PROGRESS = '#3B5BA9';
const WAITING = '#7B98E6';
const INK = '#1B2430';
const MUTED = '#5D6774';
const RULE = '#DEE2E7';
const RISK = '#9C5D00';
const SURFACE = '#FFFFFF';

const BAR = 18;
const ROW = 44;

/** Label width: the longest step name at 13px, with the tick gap, floored and capped so the plot keeps room. */
const LABEL_MIN = 156;
const LABEL_MAX = 210;
const LABEL_PX_PER_CHAR = 7.4;
const LABEL_GAP = 16;

function labelWidth(names: string[]): number {
  const longest = Math.max(0, ...names.map((n) => n.length));
  return Math.min(LABEL_MAX, Math.max(LABEL_MIN, Math.ceil(longest * LABEL_PX_PER_CHAR) + LABEL_GAP));
}

/** `mark` places the capacity tick, or just the total label when there is no limit. */
type Datum = WipRow & { total: number; mark: number };

/** Stacked horizontal bars (in progress + waiting) per step, capacity as a tick on each bar. */
export function WipChart({ rows, showCapacity = true }: { rows: WipRow[]; showCapacity?: boolean }) {
  const data: Datum[] = rows.map((r) => ({ ...r, total: r.inProgress + r.waiting, mark: r.capacity ?? r.inProgress + r.waiting }));
  const max = Math.max(1, ...data.map((d) => Math.max(d.total, d.mark)));
  const bottleneck = rows.find((r) => r.isBottleneck);
  const axisWidth = labelWidth(rows.map((r) => r.stepName));
  const held = rows.some((r) => (r.awaitingApproval ?? 0) > 0);

  return (
    <div>
      <Legend showCapacity={showCapacity} />
      <div aria-hidden inert className="mt-2" style={{ height: data.length * ROW + 28 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart layout="vertical" data={data} margin={{ top: 4, right: 40, bottom: 0, left: 0 }} barSize={BAR}>
            <XAxis
              type="number" domain={[0, max]} allowDecimals={false} tickLine={false}
              axisLine={{ stroke: RULE }} tick={{ fill: MUTED, fontSize: 12 }}
            />
            <YAxis
              type="category" dataKey="stepName" width={axisWidth} tickLine={false} axisLine={false}
              interval={0}
              tick={({ x, y, payload }: TickProps) => (
                <StepTick x={Number(x ?? 0)} y={Number(y ?? 0)} name={payload?.value ?? ''}
                  flagged={payload !== undefined && data[payload.index]?.isBottleneck === true}
                  held={payload !== undefined ? data[payload.index]?.awaitingApproval ?? 0 : 0} />
              )}
            />
            <Tooltip cursor={{ fill: '#EEF1F5' }} content={WipTooltip} isAnimationActive={false} />
            <Bar dataKey="inProgress" name="In progress" stackId="wip" fill={IN_PROGRESS}
              shape={(p: BarShapeProps) => <Segment {...p} roundEnd={(p.payload as Datum).waiting === 0} />}
              isAnimationActive={false} />
            <Bar dataKey="waiting" name="Waiting" stackId="wip" fill={WAITING}
              shape={(p: BarShapeProps) => <Segment {...p} roundEnd />}
              isAnimationActive={false} />
            <Scatter dataKey="mark" name="Capacity" shape={CapacityMark} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Text alternative: the same numbers as a table, for screen readers. */}
      {/* sr-only on a <table> does not clip it (tables ignore the 1px width) and widens the page on phones. */}
      <div className="sr-only">
      <table>
        <caption>
          {showCapacity ? <>
            Orders in progress and waiting at each step, against the step&apos;s capacity.
            {bottleneck ? ` The bottleneck is ${bottleneck.stepName}.` : ' No step is a bottleneck.'}
          </> : 'Orders in progress and waiting at each step.'}
        </caption>
        <thead>
          <tr>
            <th scope="col">Step</th><th scope="col">In progress</th><th scope="col">Waiting</th>
            {held && <th scope="col">Awaiting approval</th>}{showCapacity && <th scope="col">Capacity</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.stepId}>
              <th scope="row">{r.stepName}{r.isBottleneck ? ' (bottleneck)' : ''}</th>
              <td>{r.inProgress}</td><td>{r.waiting}</td>{held && <td>{r.awaitingApproval ?? 0}</td>}
              {showCapacity && <td>{r.capacity ?? 'No limit'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

/** `showCapacity` false: the customer portal (ADR-40), where station limits are not shown. */
function Legend({ showCapacity }: { showCapacity: boolean }) {
  return (
    <ul aria-hidden className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ background: IN_PROGRESS }} />In progress</li>
      <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ background: WAITING }} />Waiting</li>
      {showCapacity && <li className="flex items-center gap-1.5"><span className="h-3 w-0.5 rounded-full" style={{ background: INK }} />Capacity</li>}
    </ul>
  );
}

/** A stacked segment: 2px surface gap on its far side, rounded only on the data end. */
function Segment({ roundEnd, ...p }: BarShapeProps & { roundEnd: boolean }) {
  const width = Math.max(0, (p.width ?? 0) - 2);
  if (!width) return null;
  return <Rectangle x={p.x} y={p.y} width={width} height={p.height} fill={p.fill} radius={roundEnd ? [0, 4, 4, 0] : 0} />;
}

type ScatterShape = { cx?: number; cy?: number; payload?: Datum };

/**
 * Capacity tick across the bar, plus the step's total right at the bar end. The total only
 * steps past the tick when the two would touch, so it never reads as the capacity's label.
 */
function CapacityMark({ cx, cy, payload }: ScatterShape) {
  const scale = useXAxisScale();
  if (cx === undefined || cy === undefined || !payload) return null;
  const barEnd = scale?.(payload.total) ?? cx;
  if (payload.capacity === null) {
    return <text x={barEnd + 6} y={cy} dy="0.35em" fontSize={12} fill={INK} fontWeight={500}>{payload.total}</text>;
  }
  const labelX = cx >= barEnd - 2 && cx <= barEnd + 18 ? cx + 8 : barEnd + 6;
  return (
    <g>
      <line x1={cx} x2={cx} y1={cy - BAR / 2 - 4} y2={cy + BAR / 2 + 4} stroke={SURFACE} strokeWidth={4} />
      <line x1={cx} x2={cx} y1={cy - BAR / 2 - 4} y2={cy + BAR / 2 + 4} stroke={INK} strokeWidth={2} strokeLinecap="round" />
      <text x={labelX} y={cy} dy="0.35em" fontSize={12} fill={INK} fontWeight={500}>{payload.total}</text>
    </g>
  );
}

type TickProps = { x?: number | string; y?: number | string; payload?: { value: string; index: number } };

/** Step name, with the bottleneck flagged in words (colour only reinforces it), and any orders held for approval. */
function StepTick({ x, y, name, flagged, held }: { x: number; y: number; name: string; flagged: boolean; held: number }) {
  const note = flagged ? 'Bottleneck' : held > 0 ? `${held} awaiting approval` : null;
  return (
    <g>
      <text x={x - 8} y={y} dy={note ? '-0.25em' : '0.35em'} textAnchor="end" fontSize={13} fill={INK}>{name}</text>
      {note && (
        <text x={x - 8} y={y} dy="1.05em" textAnchor="end" fontSize={12} fontWeight={flagged ? 600 : 400} fill={flagged ? RISK : MUTED}>{note}</text>
      )}
    </g>
  );
}

function WipTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<TooltipPayloadEntry> }) {
  const d = payload?.[0]?.payload as Datum | undefined;
  if (!active || !d) return null;
  const line = (color: string, label: string, value: number, bar = true) => (
    <div className="flex items-center gap-2">
      <span className={bar ? 'h-0.5 w-3 rounded-full' : 'h-3 w-0.5 rounded-full'} style={{ background: color }} />
      <span className="font-semibold tabular-nums">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </div>
  );
  return (
    <div className="grid gap-1 rounded-md border border-border bg-popover px-3 py-2 text-[0.8125rem] shadow-sm">
      <div className="font-medium">{d.stepName}{d.isBottleneck ? ' · bottleneck' : ''}</div>
      {line(IN_PROGRESS, 'in progress', d.inProgress)}
      {line(WAITING, 'waiting', d.waiting)}
      {(d.awaitingApproval ?? 0) > 0 && <div className="text-muted-foreground">{d.awaitingApproval} awaiting the customer&apos;s approval</div>}
      {d.capacity === null
        ? <div className="text-muted-foreground">No capacity limit</div>
        : line(INK, 'capacity', d.capacity, false)}
    </div>
  );
}

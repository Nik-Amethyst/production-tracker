/**
 * Demo seed definitions — the single source of truth for the §5.4 workflow.
 * Also used by tests/helpers/fixtures.ts.
 */

export type SeedUom = { code: string; name: string; dimension: 'MASS' | 'VOLUME' | 'COUNT' | 'TIME' };

export const UOMS: readonly SeedUom[] = [
  { code: 'kg', name: 'Kilogram', dimension: 'MASS' },
  { code: 'g', name: 'Gram', dimension: 'MASS' },
  { code: 'm³', name: 'Cubic metre', dimension: 'VOLUME' },
  { code: 'L', name: 'Litre', dimension: 'VOLUME' },
  { code: 'cyl', name: 'Cylinder', dimension: 'COUNT' },
  { code: 'kit', name: 'Kit', dimension: 'COUNT' },
  { code: 'box', name: 'Box', dimension: 'COUNT' },
  { code: 'pcs', name: 'Pieces', dimension: 'COUNT' },
  { code: 'h', name: 'Hour', dimension: 'TIME' },
  { code: 'min', name: 'Minute', dimension: 'TIME' },
  { code: 'cycle', name: 'Cycle', dimension: 'COUNT' },
];

/** 1 `from` = `factor` × `to`; `resource` (a resource code) makes it a pack size for that material. */
export type SeedConversion = { from: string; to: string; factor: number; resource?: string };

export const CONVERSIONS: readonly SeedConversion[] = [
  { from: 'kg', to: 'g', factor: 1000 },
  { from: 'm³', to: 'L', factor: 1000 },
  { from: 'h', to: 'min', factor: 60 },
  { from: 'cyl', to: 'm³', factor: 10, resource: 'ARGON' },
  { from: 'box', to: 'kit', factor: 10, resource: 'PACK' },
];

export type SeedResource = {
  code: string; name: string; kind: 'MATERIAL' | 'MACHINE' | 'LABOUR'; unit: string;
  initialStock: number | null; lowStockThreshold: number | null;
};

export const RESOURCES: readonly SeedResource[] = [
  { code: 'TI64', name: 'Ti-6Al-4V powder', kind: 'MATERIAL', unit: 'kg', initialStock: 30, lowStockThreshold: 5 },
  { code: 'ARGON', name: 'Argon gas', kind: 'MATERIAL', unit: 'm³', initialStock: 30, lowStockThreshold: 20 },
  { code: 'PACK', name: 'Sterile packaging kit', kind: 'MATERIAL', unit: 'kit', initialStock: 40, lowStockThreshold: 10 },
  { code: 'PA12', name: 'PA12 nylon powder', kind: 'MATERIAL', unit: 'kg', initialStock: 10, lowStockThreshold: 3 },
  { code: 'SLM', name: 'SLM printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'SLS', name: 'SLS printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'FURNACE', name: 'Heat-treatment furnace', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'CNC', name: 'CNC machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'CMM', name: 'CMM machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'STERI', name: 'Sterilisation cycle', kind: 'MACHINE', unit: 'cycle', initialStock: null, lowStockThreshold: null },
  { code: 'ENG', name: 'Design engineer', kind: 'LABOUR', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'TECH', name: 'Technician', kind: 'LABOUR', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'QA', name: 'QA inspector', kind: 'LABOUR', unit: 'h', initialStock: null, lowStockThreshold: null },
];

/** Opening-stock lots (PR-0001), by material code; the quantities are RESOURCES[].initialStock. */
export const OPENING_LOTS: Readonly<Record<string, string>> = {
  TI64: 'TI64-2611-A', ARGON: 'AR-2611-A', PACK: 'PK-2611-A', PA12: 'PA12-2611-A',
};

/** Receipts after the opening stock. `daysAgo` null = created now and left as a draft. */
export type SeedReceipt = {
  supplier: string; supplierRef: string; note: string; daysAgo: number | null;
  lines: { resource: string; quantity: number; unit: string; lot: string }[];
};

export const RECEIPTS: readonly SeedReceipt[] = [
  {
    supplier: 'Nordic Gas Supply', supplierRef: 'DN-4471', note: 'Argon top-up in cylinders', daysAgo: 5,
    lines: [{ resource: 'ARGON', quantity: 3, unit: 'cyl', lot: 'AR-2611-B' }],
  },
  {
    supplier: 'MedPack Ltd', supplierRef: '', note: 'Waiting for the delivery to arrive', daysAgo: null,
    lines: [{ resource: 'PACK', quantity: 2, unit: 'box', lot: '' }],
  },
];

export type StepCode = 'DESIGN' | 'PRINT' | 'POST' | 'CNC' | 'QC' | 'CLEAN' | 'PACK';

export type SeedStep = {
  code: StepCode; name: string; capacity: number; isInspection: boolean; description: string;
  recipe: readonly (readonly [string, number])[];
  /** Typical duration in hours, used only to space back-dated demo history. */
  hours: number;
};

export const STEPS: readonly SeedStep[] = [
  {
    code: 'DESIGN', name: 'Design Review', capacity: 3, isInspection: false, hours: 4,
    description: 'Engineer reviews the patient-specific design against the CT data.',
    recipe: [['ENG', 1.5]],
  },
  {
    code: 'PRINT', name: '3D Printing (SLM)', capacity: 2, isInspection: false, hours: 14,
    description: 'Selective laser melting of Ti-6Al-4V powder under argon.',
    recipe: [['TI64', 0.6], ['ARGON', 2], ['SLM', 6], ['TECH', 0.5]],
  },
  {
    code: 'POST', name: 'Post-processing', capacity: 3, isInspection: false, hours: 8,
    description: 'Stress relief heat treatment and support removal.',
    recipe: [['FURNACE', 3], ['TECH', 1]],
  },
  {
    code: 'CNC', name: 'CNC Finishing', capacity: 2, isInspection: false, hours: 5,
    description: 'Machining of mating surfaces and screw holes to tolerance.',
    recipe: [['CNC', 1.5], ['TECH', 1]],
  },
  {
    code: 'QC', name: 'Quality Inspection', capacity: 2, isInspection: true, hours: 3,
    description: 'Dimensional check on the CMM and visual/CT inspection.',
    recipe: [['CMM', 0.5], ['QA', 1]],
  },
  {
    code: 'CLEAN', name: 'Cleaning & Sterilisation', capacity: 2, isInspection: false, hours: 4,
    description: 'Ultrasonic cleaning followed by a validated sterilisation cycle.',
    recipe: [['STERI', 1], ['TECH', 0.5]],
  },
  {
    code: 'PACK', name: 'Packaging & Release', capacity: 3, isInspection: false, hours: 2,
    description: 'Sterile packaging, labelling and batch release.',
    recipe: [['PACK', 1], ['TECH', 0.25]],
  },
];

/** The SLS polymer station: sorted right after PRINT, but not part of the global workflow (no recipe lines). */
export const SLS_STATION = {
  code: 'SLS', name: '3D Printing (SLS polymer)', capacity: 1, isInspection: false,
  description: 'Selective laser sintering of PA12 nylon powder.',
} as const;
export type StationCode = StepCode | 'SLS';

export type SeedProduct = {
  code: string; name: string; description: string;
  route: readonly StationCode[];
  /** Per-unit overrides of a station recipe (material or machine/labour), by station then resource. */
  recipe?: Partial<Record<StationCode, readonly (readonly [string, number])[]>>;
};

const METAL: readonly StationCode[] = ['DESIGN', 'PRINT', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK'];
const metal = (powder: number) => ({ PRINT: [['TI64', powder], ['ARGON', 2], ['SLM', 6], ['TECH', 0.5]] } as const);

/** 8 products (§6): their SOP and BOM are derived from STEPS recipes plus the overrides here. */
export const PRODUCTS: readonly SeedProduct[] = [
  { code: 'CRANIAL', name: 'Cranial plate', description: 'Patient-specific titanium cranial plate.', route: METAL, recipe: metal(0.6) },
  { code: 'MANDIBLE', name: 'Mandible reconstruction plate', description: 'Titanium plate for mandibular reconstruction.', route: METAL, recipe: metal(0.8) },
  { code: 'ACETAB', name: 'Acetabular cup', description: 'Patient-specific titanium acetabular cup.', route: METAL, recipe: metal(1.2) },
  { code: 'SPINE', name: 'Spinal cage', description: 'Titanium interbody fusion cage.', route: METAL, recipe: metal(0.4) },
  { code: 'TALUS', name: 'Talus replacement', description: 'Patient-specific titanium talus.', route: METAL, recipe: metal(0.9) },
  { code: 'HEMIPELVIS', name: 'Hemipelvis reconstruction implant', description: 'Large titanium pelvic reconstruction implant.', route: METAL, recipe: metal(2.5) },
  {
    code: 'ORBITAL', name: 'Orbital floor implant', description: 'Titanium orbital floor implant; no CNC finishing.',
    route: ['DESIGN', 'PRINT', 'POST', 'QC', 'CLEAN', 'PACK'], recipe: metal(0.6),
  },
  {
    code: 'KNEE-GUIDE', name: 'Knee cutting guide', description: 'Patient-specific polymer knee cutting guide.',
    route: ['DESIGN', 'SLS', 'QC', 'CLEAN', 'PACK'],
    recipe: { SLS: [['PA12', 0.3], ['SLS', 4], ['TECH', 0.5]] },
  },
];

export const ACTORS = ['Ploy', 'Arthit', 'Nok', 'Somchai'] as const;

/** Where an order's seeded history stops. */
export type SeedEnd =
  | { kind: 'COMPLETED' }
  | { kind: 'AT'; step: StepCode; stage: 'WAITING' | 'IN_PROGRESS' }
  | { kind: 'CANCELLED'; step: StepCode; reason: string };

export type SeedOrder = {
  product: string; caseRef: string; quantity: number; priority: 'NORMAL' | 'URGENT';
  /** Due date = now's local date + this many days. */
  dueInDays: number;
  /** Creation time = (now − 12 days) + this many hours. */
  createdAtHour: number;
  end: SeedEnd;
  /** Fail QC once, sending the order back to this step. */
  rework?: { to: StepCode; reason: string };
};

export const REWORK_REASON = 'Porosity found in CT scan';

/**
 * 15 orders, in creation order (ORD-0001 … ORD-0015). ORD-0008 is created late enough (hour 158) that
 * its argon is reserved only after the PR-0002 cylinders arrive (opening argon is 30 m³).
 */
export const ORDERS: readonly SeedOrder[] = [
  { product: 'Cranial plate — left parietal', caseRef: 'CASE-2611-01', quantity: 2, priority: 'NORMAL', dueInDays: -4, createdAtHour: 1, end: { kind: 'COMPLETED' } },
  { product: 'Mandible reconstruction plate', caseRef: 'CASE-2611-02', quantity: 1, priority: 'NORMAL', dueInDays: -2, createdAtHour: 10, end: { kind: 'COMPLETED' } },
  {
    product: 'Acetabular cup', caseRef: 'CASE-2611-03', quantity: 2, priority: 'URGENT', dueInDays: 3, createdAtHour: 20,
    end: { kind: 'AT', step: 'CNC', stage: 'WAITING' }, rework: { to: 'PRINT', reason: REWORK_REASON },
  },
  {
    product: 'Patient-specific knee cutting guide', caseRef: 'CASE-2611-04', quantity: 2, priority: 'NORMAL', dueInDays: 4, createdAtHour: 36,
    end: { kind: 'CANCELLED', step: 'PRINT', reason: 'Surgery postponed — surgeon requested a revised plan' },
  },
  { product: 'Orbital floor implant', caseRef: 'CASE-2611-05', quantity: 1, priority: 'NORMAL', dueInDays: 1, createdAtHour: 60, end: { kind: 'AT', step: 'PACK', stage: 'WAITING' } },
  { product: 'Spinal cage L4–L5', caseRef: 'CASE-2611-06', quantity: 3, priority: 'NORMAL', dueInDays: 2, createdAtHour: 80, end: { kind: 'AT', step: 'CLEAN', stage: 'IN_PROGRESS' } },
  { product: 'Zygomatic implant', caseRef: 'CASE-2611-07', quantity: 1, priority: 'NORMAL', dueInDays: -1, createdAtHour: 100, end: { kind: 'AT', step: 'QC', stage: 'WAITING' } },
  { product: 'Tibial plateau plate', caseRef: 'CASE-2611-08', quantity: 3, priority: 'NORMAL', dueInDays: 5, createdAtHour: 158, end: { kind: 'AT', step: 'CNC', stage: 'IN_PROGRESS' } },
  { product: 'Cranial plate — right frontal', caseRef: 'CASE-2611-09', quantity: 1, priority: 'NORMAL', dueInDays: 6, createdAtHour: 160, end: { kind: 'AT', step: 'POST', stage: 'IN_PROGRESS' } },
  { product: 'Sternal reconstruction plate', caseRef: 'CASE-2611-10', quantity: 2, priority: 'NORMAL', dueInDays: 7, createdAtHour: 180, end: { kind: 'AT', step: 'POST', stage: 'WAITING' } },
  { product: 'Spinal cage C5–C6', caseRef: 'CASE-2611-11', quantity: 2, priority: 'URGENT', dueInDays: 1, createdAtHour: 200, end: { kind: 'AT', step: 'PRINT', stage: 'IN_PROGRESS' } },
  { product: 'Glenoid component', caseRef: 'CASE-2611-12', quantity: 1, priority: 'NORMAL', dueInDays: 8, createdAtHour: 220, end: { kind: 'AT', step: 'PRINT', stage: 'IN_PROGRESS' } },
  { product: 'Hemipelvis reconstruction implant', caseRef: 'CASE-2611-13', quantity: 1, priority: 'NORMAL', dueInDays: 10, createdAtHour: 240, end: { kind: 'AT', step: 'PRINT', stage: 'WAITING' } },
  { product: 'Mandibular condyle prosthesis', caseRef: 'CASE-2611-14', quantity: 1, priority: 'URGENT', dueInDays: 6, createdAtHour: 262, end: { kind: 'AT', step: 'DESIGN', stage: 'IN_PROGRESS' } },
  { product: 'Talus replacement', caseRef: 'CASE-2611-15', quantity: 1, priority: 'NORMAL', dueInDays: 12, createdAtHour: 276, end: { kind: 'AT', step: 'DESIGN', stage: 'WAITING' } },
];

/**
 * Actual quantity used per unit, deterministic from the order index, so planned-vs-actual
 * variance shows up on a few steps (e.g. powder 0.65 kg vs 0.6 planned).
 */
export function actualPerUnit(orderIndex: number, step: StepCode, resource: string, planned: number): number {
  if (step === 'PRINT' && resource === 'TI64' && orderIndex % 3 === 0) return 0.65;
  if (step === 'PRINT' && resource === 'ARGON' && orderIndex % 4 === 1) return 2.2;
  if (step === 'PRINT' && resource === 'SLM' && orderIndex % 4 === 2) return 6.5;
  if (step === 'POST' && resource === 'TECH' && orderIndex % 3 === 1) return 1.25;
  return planned;
}

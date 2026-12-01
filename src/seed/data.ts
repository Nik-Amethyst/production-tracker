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
  code: string; name: string; kind: 'MATERIAL' | 'MACHINE'; unit: string;
  initialStock: number | null; lowStockThreshold: number | null;
  /** Each lot has an expiry date (ADR-35). */
  hasExpiry?: boolean;
};

export const RESOURCES: readonly SeedResource[] = [
  { code: 'TI64', name: 'Ti-6Al-4V powder', kind: 'MATERIAL', unit: 'kg', initialStock: 30, lowStockThreshold: 5, hasExpiry: true },
  { code: 'ARGON', name: 'Argon gas', kind: 'MATERIAL', unit: 'm³', initialStock: 30, lowStockThreshold: 20 },
  { code: 'PACK', name: 'Sterile packaging kit', kind: 'MATERIAL', unit: 'kit', initialStock: 40, lowStockThreshold: 10, hasExpiry: true },
  { code: 'PA12', name: 'PA12 nylon powder', kind: 'MATERIAL', unit: 'kg', initialStock: 10, lowStockThreshold: 3, hasExpiry: true },
  { code: 'SLM', name: 'SLM printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'SLS', name: 'SLS printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'FURNACE', name: 'Heat-treatment furnace', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'CNC', name: 'CNC machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'CMM', name: 'CMM machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'STERI', name: 'Sterilisation cycle', kind: 'MACHINE', unit: 'cycle', initialStock: null, lowStockThreshold: null },
];

/** Labour roles and the stations each may work at (ADR-32). Several roles can share a station. */
export type SeedRole<S extends string = StationCode> = { code: string; name: string; description: string; stations: readonly S[] };

export const ROLES: readonly SeedRole[] = [
  { code: 'ENG', name: 'Design engineer', description: 'Reviews designs against the CT data.', stations: ['DESIGN'] },
  {
    code: 'TECH', name: 'Technician', description: 'Runs the printers, furnace, CNC and cleaning line.',
    stations: ['PRINT', 'SLS', 'POST', 'CNC', 'CLEAN', 'PACK'],
  },
  { code: 'MACH', name: 'Machinist', description: 'CNC finishing and support removal.', stations: ['POST', 'CNC'] },
  { code: 'QA', name: 'QA inspector', description: 'Inspects parts and releases batches.', stations: ['QC', 'PACK'] },
];

/**
 * The physical machines (ADR-34): ID, name, type (a MACHINE resource code) and station. Each
 * MACHINES station has as many as its capacity; CNC-03 is a spare that stands at no station.
 */
export type SeedMachine<S extends string = StationCode> = { code: string; name: string; type: string; station: S | null };

export const MACHINES: readonly SeedMachine[] = [
  { code: 'SLM-01', name: 'Metal printer A', type: 'SLM', station: 'PRINT' },
  { code: 'SLM-02', name: 'Metal printer B', type: 'SLM', station: 'PRINT' },
  { code: 'SLS-01', name: 'Polymer printer', type: 'SLS', station: 'SLS' },
  { code: 'FURN-01', name: 'Vacuum furnace 1', type: 'FURNACE', station: 'POST' },
  { code: 'FURN-02', name: 'Vacuum furnace 2', type: 'FURNACE', station: 'POST' },
  { code: 'FURN-03', name: 'Vacuum furnace 3', type: 'FURNACE', station: 'POST' },
  { code: 'CNC-01', name: '5-axis mill', type: 'CNC', station: 'CNC' },
  { code: 'CNC-02', name: '3-axis mill', type: 'CNC', station: 'CNC' },
  { code: 'CNC-03', name: 'Spare mill', type: 'CNC', station: null },
  { code: 'CMM-01', name: 'Bridge CMM', type: 'CMM', station: 'QC' },
  { code: 'CMM-02', name: 'Portable CMM arm', type: 'CMM', station: 'QC' },
  { code: 'AUTO-01', name: 'Autoclave 1', type: 'STERI', station: 'CLEAN' },
  { code: 'AUTO-02', name: 'Autoclave 2', type: 'STERI', station: 'CLEAN' },
];

/** The people who do the work, by role code. Names are unique. */
export const LABOUR: readonly { name: string; role: string }[] = [
  { name: 'Kanya', role: 'ENG' }, { name: 'Pim', role: 'ENG' }, { name: 'Thanawat', role: 'ENG' },
  { name: 'Somsak', role: 'TECH' }, { name: 'Wichai', role: 'TECH' }, { name: 'Malee', role: 'TECH' },
  { name: 'Jirapat', role: 'TECH' }, { name: 'Narong', role: 'TECH' },
  { name: 'Anan', role: 'MACH' }, { name: 'Suda', role: 'MACH' },
  { name: 'Daranee', role: 'QA' }, { name: 'Preecha', role: 'QA' },
];

/**
 * Opening-stock lots (PR-0001). Per material they add up to RESOURCES[].initialStock.
 * `expiresInDays` is from now (ADR-35): TI64-2611-B expires before TI64-2611-A, so steps use it
 * first (FEFO); PK-2610-X expired 3 days ago, so what is left of it is blocked; PA12 runs out soon.
 */
export type SeedLot = { resource: string; lot: string; quantity: number; expiresInDays?: number };

export const OPENING_LOTS: readonly SeedLot[] = [
  { resource: 'TI64', lot: 'TI64-2611-A', quantity: 25, expiresInDays: 400 },
  { resource: 'TI64', lot: 'TI64-2611-B', quantity: 5, expiresInDays: 60 },
  { resource: 'ARGON', lot: 'AR-2611-A', quantity: 30 },
  { resource: 'PACK', lot: 'PK-2611-A', quantity: 30, expiresInDays: 200 },
  { resource: 'PACK', lot: 'PK-2610-X', quantity: 10, expiresInDays: -3 },
  { resource: 'PA12', lot: 'PA12-2611-A', quantity: 10, expiresInDays: 20 },
  // ADR-47: pedicle screws made before and counted on the shelf, kept as kit components.
  { resource: 'SCREW', lot: 'LOT-SCREW-2610-01', quantity: 6 },
];

/** Receipts after the opening stock. `daysAgo` null = created now and left as a draft. */
export type SeedReceipt = {
  supplier: string; supplierRef: string; note: string; daysAgo: number | null;
  /** `expiresInDays`: from now; negative = already expired (ADR-35). */
  lines: { resource: string; quantity: number; unit: string; lot: string; expiresInDays?: number }[];
};

export const RECEIPTS: readonly SeedReceipt[] = [
  {
    supplier: 'Nordic Gas Supply', supplierRef: 'DN-4471', note: 'Argon top-up in cylinders', daysAgo: 5,
    lines: [{ resource: 'ARGON', quantity: 3, unit: 'cyl', lot: 'AR-2611-B' }],
  },
  {
    supplier: 'MedPack Ltd', supplierRef: '', note: 'Waiting for the delivery to arrive', daysAgo: null,
    lines: [{ resource: 'PACK', quantity: 2, unit: 'box', lot: 'PK-2612-A', expiresInDays: 365 }],
  },
];

export type StepCode = 'DESIGN' | 'PRINT' | 'POST' | 'CNC' | 'QC' | 'CLEAN' | 'PACK';

export type SeedStep = {
  code: StepCode; name: string; capacity: number; isInspection: boolean; description: string;
  /**
   * ADR-43: the customer approves this step's work before the order moves on. Off for every
   * step in the demo (the brief's user is the factory's staff); staff turn it on per station.
   */
  needsApproval?: boolean;
  /**
   * How the station's limit is set (ADR-34). Default MACHINES: the machines below, whose count
   * per station equals `capacity`. Design Review counts its engineers; Packaging has a typed number.
   */
  capacityMode?: 'MACHINES' | 'LABOUR' | 'FIXED' | 'UNLIMITED';
  recipe: readonly (readonly [string, number])[];
  /** Typical duration in hours, used only to space back-dated demo history. */
  hours: number;
};

export const STEPS: readonly SeedStep[] = [
  {
    code: 'DESIGN', name: 'Design Review', capacity: 3, capacityMode: 'LABOUR', isInspection: false, hours: 4,
    description: 'Engineer reviews the patient-specific design against the CT data.',
    recipe: [],
  },
  {
    code: 'PRINT', name: '3D Printing (SLM)', capacity: 2, isInspection: false, hours: 14,
    description: 'Selective laser melting of Ti-6Al-4V powder under argon.',
    recipe: [['TI64', 0.6], ['ARGON', 2], ['SLM', 6]],
  },
  {
    code: 'POST', name: 'Post-processing', capacity: 3, isInspection: false, hours: 8,
    description: 'Stress relief heat treatment and support removal.',
    recipe: [['FURNACE', 3]],
  },
  {
    code: 'CNC', name: 'CNC Finishing', capacity: 2, isInspection: false, hours: 5,
    description: 'Machining of mating surfaces and screw holes to tolerance.',
    recipe: [['CNC', 1.5]],
  },
  {
    code: 'QC', name: 'Quality Inspection', capacity: 2, isInspection: true, hours: 3,
    description: 'Dimensional check on the CMM and visual/CT inspection.',
    recipe: [['CMM', 0.5]],
  },
  {
    code: 'CLEAN', name: 'Cleaning & Sterilisation', capacity: 2, isInspection: false, hours: 4,
    description: 'Ultrasonic cleaning followed by a validated sterilisation cycle.',
    recipe: [['STERI', 1]],
  },
  {
    code: 'PACK', name: 'Packaging & Release', capacity: 3, capacityMode: 'FIXED', isInspection: false, hours: 2,
    description: 'Sterile packaging, labelling and batch release.',
    recipe: [['PACK', 1]],
  },
];

/** The SLS polymer station: sorted right after PRINT; only KNEE-GUIDE routes through it. */
export const SLS_STATION = {
  code: 'SLS', name: '3D Printing (SLS polymer)', capacity: 1, isInspection: false, hours: 10,
  description: 'Selective laser sintering of PA12 nylon powder.',
  recipe: [] as readonly (readonly [string, number])[],
} as const;
export type StationCode = StepCode | 'SLS';

/** A station of any data set: a step definition with its own code. */
export type SeedStation<S extends string = StationCode> = Omit<SeedStep, 'code'> & { code: S };

export type SeedProduct<S extends string = StationCode> = {
  code: string; name: string; description: string;
  route: readonly S[];
  /** Per-unit overrides of a station recipe (material or machine), by station then resource. */
  recipe?: Partial<Record<S, readonly (readonly [string, number])[]>>;
  /** ADR-35: a finished device expires this long after it finished. */
  shelfLife?: { amount: number; unit: 'DAY' | 'MONTH' | 'YEAR' };
  /** ADR-36, ADR-47: patient-specific implants carry a serial per unit; default a lot per order. */
  tracking?: 'SERIAL' | 'LOT' | 'BOTH';
};

const METAL: readonly StationCode[] = ['DESIGN', 'PRINT', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK'];
const metal = (powder: number) => ({ PRINT: [['TI64', powder], ['ARGON', 2], ['SLM', 6]] } as const);

/** 8 products (§6): their SOP and BOM are derived from STEPS recipes plus the overrides here. */
export const PRODUCTS: readonly SeedProduct[] = [
  { code: 'CRANIAL', name: 'Cranial plate', description: 'Patient-specific titanium cranial plate.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(0.6) },
  { code: 'MANDIBLE', name: 'Mandible reconstruction plate', description: 'Titanium plate for mandibular reconstruction.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(0.8) },
  { code: 'ACETAB', name: 'Acetabular cup', description: 'Patient-specific titanium acetabular cup.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(1.2) },
  { code: 'SPINE', name: 'Spinal cage', description: 'Titanium interbody fusion cage.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(0.4) },
  { code: 'TALUS', name: 'Talus replacement', description: 'Patient-specific titanium talus.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(0.9) },
  { code: 'HEMIPELVIS', name: 'Hemipelvis reconstruction implant', description: 'Large titanium pelvic reconstruction implant.', shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL', route: METAL, recipe: metal(2.5) },
  {
    code: 'ORBITAL', name: 'Orbital floor implant', description: 'Titanium orbital floor implant; no CNC finishing.',
    route: ['DESIGN', 'PRINT', 'POST', 'QC', 'CLEAN', 'PACK'], recipe: metal(0.6), shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'SERIAL',
  },
  {
    code: 'KNEE-GUIDE', name: 'Knee cutting guide', description: 'Patient-specific polymer knee cutting guide.',
    route: ['DESIGN', 'SLS', 'QC', 'CLEAN', 'PACK'],
    recipe: { SLS: [['PA12', 0.3], ['SLS', 4]] },
    // A polymer guide is used soon after it is made.
    shelfLife: { amount: 6, unit: 'MONTH' },
  },
  // ADR-47: a product made of products. A kit is 2 rods and 4 screws, sterilised and packed together;
  // rods and screws are made here, and an order of kits makes sub-orders for what stock does not cover.
  {
    code: 'ROD', name: 'Spinal rod', description: 'Titanium rod for posterior spinal fixation; a kit component.',
    route: ['PRINT', 'POST', 'CNC', 'QC'], recipe: metal(0.2), shelfLife: { amount: 5, unit: 'YEAR' },
  },
  {
    code: 'SCREW', name: 'Pedicle screw', description: 'Titanium pedicle screw; a kit component.',
    route: ['PRINT', 'POST', 'CNC', 'QC'], recipe: metal(0.05), shelfLife: { amount: 5, unit: 'YEAR' },
  },
  {
    code: 'KIT', name: 'Spinal fixation kit', description: '2 spinal rods and 4 pedicle screws, sterilised and packed as one kit.',
    route: ['CLEAN', 'PACK'], recipe: { PACK: [['PACK', 1], ['ROD', 2], ['SCREW', 4]] }, shelfLife: { amount: 5, unit: 'YEAR' },
  },
];

/** All 8 stations in board order (SLS right after PRINT). */
export const STATIONS: readonly SeedStation[] = [
  ...STEPS.slice(0, 2), SLS_STATION, ...STEPS.slice(2),
];

/** A product's per-unit lines at one station on its route: the override, else the station's recipe. */
export function productLines<S extends string>(
  p: SeedProduct<S>, code: S, stations: readonly SeedStation<S>[] = STATIONS as unknown as readonly SeedStation<S>[],
): readonly (readonly [string, number])[] {
  return p.recipe?.[code] ?? stations.find((s) => s.code === code)!.recipe;
}

/** The parts of a data set a product definition is read against (default: the classic data). */
export type DefinitionContext = { resources: readonly SeedResource[]; stations: readonly SeedStation<string>[] };

/**
 * The SOP + BOM that `saveDefinition` takes for a seed product: machine lines on the
 * operation, materials in the BOM attached to that operation; instructions from the station.
 */
export function productDefinition<S extends string>(
  p: SeedProduct<S>, res: Record<string, number>, station: Record<string, number>,
  d: DefinitionContext = { resources: RESOURCES, stations: STATIONS },
): {
  operations: { sequence: number; stationId: number; instructions: string; resources: { resourceId: number; quantityPerUnit: number }[] }[];
  bom: { resourceId: number; quantityPerUnit: number; operationSeq: number }[];
  shelfLife: { amount: number; unit: 'DAY' | 'MONTH' | 'YEAR' } | null;
  hasLot: boolean; hasSerial: boolean;
} {
  // A code that is not a resource is another product: a component, kept in stock like a material (ADR-47).
  const kind = (c: string) => d.resources.find((r) => r.code === c)?.kind ?? 'MATERIAL';
  const stations = d.stations as readonly SeedStation<S>[];
  const operations = p.route.map((code, i) => ({
    sequence: i + 1, stationId: station[code], instructions: stations.find((s) => s.code === code)!.description,
    resources: productLines(p, code, stations).filter(([c]) => kind(c) !== 'MATERIAL')
      .map(([c, q]) => ({ resourceId: res[c], quantityPerUnit: q })),
  }));
  const bom = p.route.flatMap((code, i) => productLines(p, code, stations).filter(([c]) => kind(c) === 'MATERIAL')
    .map(([c, q]) => ({ resourceId: res[c], quantityPerUnit: q, operationSeq: i + 1 })));
  const t = p.tracking ?? 'LOT';
  return { operations, bom, shelfLife: p.shelfLife ?? null, hasLot: t !== 'SERIAL', hasSerial: t !== 'LOT' };
}

export const ACTORS = ['Ploy', 'Arthit', 'Nok', 'Somchai'] as const;

/** Where an order's seeded history stops. */
export type SeedEnd<S extends string = StationCode> =
  | { kind: 'COMPLETED' }
  /** APPROVAL: the step is done and waits for the customer's approval (ADR-43). */
  | { kind: 'AT'; step: S; stage: 'WAITING' | 'IN_PROGRESS' | 'APPROVAL' }
  | { kind: 'CANCELLED'; step: S; reason: string };

/** Fictional customers (ADR-36); seed orders go to them in turn. */
export type SeedCustomer = { code: string; name: string; contactName: string; phone: string; email: string; address: string };

export const CUSTOMERS: readonly SeedCustomer[] = [
  { code: 'NGH', name: 'Northgate General Hospital', contactName: 'Dr. Arun', phone: '02 555 0101', email: 'ortho@northgate.example', address: '12 River Road, Bangkok' },
  { code: 'LSMC', name: 'Lakeside Medical Centre', contactName: 'Dr. Mali', phone: '02 555 0102', email: 'theatre@lakeside.example', address: '88 Lake Avenue, Nonthaburi' },
  { code: 'HCC', name: 'Hillcrest Cranio Clinic', contactName: 'Dr. Krit', phone: '053 555 0103', email: 'cases@hillcrest.example', address: '5 Hill Street, Chiang Mai' },
  { code: 'SBH', name: 'Seabreeze Hospital', contactName: 'Dr. Nida', phone: '038 555 0104', email: 'implants@seabreeze.example', address: '201 Beach Road, Chonburi' },
  { code: 'EVO', name: 'East Valley Orthopaedics', contactName: 'Dr. Ploen', phone: '043 555 0105', email: 'orders@eastvalley.example', address: '9 Valley Lane, Khon Kaen' },
  { code: 'CPS', name: 'Central Paediatric Surgery', contactName: 'Dr. Wan', phone: '02 555 0106', email: 'surgery@centralpaeds.example', address: '40 Park Road, Bangkok' },
];

export type SeedOrder<S extends string = StationCode> = {
  /** A product code from PRODUCTS. */
  product: string; caseRef: string; quantity: number; priority: 'NORMAL' | 'URGENT';
  /** Due date = now's local date + this many days. */
  dueInDays: number;
  /** Creation time = (now − 12 days) + this many hours. */
  createdAtHour: number;
  end: SeedEnd<S>;
  /** Fail QC once, sending the order back to the operation at this station. */
  rework?: { to: S; reason: string };
  /** A customer code; default: the customers in turn, by order index. */
  customer?: string;
  /**
   * Items of one customer order (ADR-49): consecutive orders with the same key are created together
   * as one CO-…, with the first item's customer, case reference, due date, priority and time.
   */
  customerOrder?: string;
};

export const REWORK_REASON = 'Porosity found in CT scan';

/**
 * 15 orders, in creation order (ORD-0001 … ORD-0015). ORD-0008 is created late enough (hour 158) that
 * its argon is reserved only after the PR-0002 cylinders arrive (opening argon is 30 m³).
 */
export const ORDERS: readonly SeedOrder[] = [
  { product: 'CRANIAL', caseRef: 'CASE-2611-01', quantity: 2, priority: 'NORMAL', dueInDays: -4, createdAtHour: 1, end: { kind: 'COMPLETED' } },
  { product: 'MANDIBLE', caseRef: 'CASE-2611-02', quantity: 1, priority: 'NORMAL', dueInDays: -2, createdAtHour: 10, end: { kind: 'COMPLETED' } },
  {
    product: 'ACETAB', caseRef: 'CASE-2611-03', quantity: 2, priority: 'URGENT', dueInDays: 3, createdAtHour: 20,
    end: { kind: 'AT', step: 'CNC', stage: 'WAITING' }, rework: { to: 'PRINT', reason: REWORK_REASON },
  },
  {
    product: 'KNEE-GUIDE', caseRef: 'CASE-2611-04', quantity: 2, priority: 'NORMAL', dueInDays: 4, createdAtHour: 36,
    end: { kind: 'CANCELLED', step: 'SLS', reason: 'Surgery postponed — surgeon requested a revised plan' },
  },
  { product: 'ORBITAL', caseRef: 'CASE-2611-05', quantity: 1, priority: 'NORMAL', dueInDays: 1, createdAtHour: 60, end: { kind: 'AT', step: 'PACK', stage: 'WAITING' } },
  { product: 'SPINE', caseRef: 'CASE-2611-06', quantity: 3, priority: 'NORMAL', dueInDays: 2, createdAtHour: 80, end: { kind: 'AT', step: 'CLEAN', stage: 'IN_PROGRESS' } },
  { product: 'ORBITAL', caseRef: 'CASE-2611-07', quantity: 1, priority: 'NORMAL', dueInDays: -1, createdAtHour: 100, end: { kind: 'AT', step: 'QC', stage: 'WAITING' } },
  { product: 'TALUS', caseRef: 'CASE-2611-08', quantity: 3, priority: 'NORMAL', dueInDays: 5, createdAtHour: 158, end: { kind: 'AT', step: 'CNC', stage: 'IN_PROGRESS' } },
  { product: 'CRANIAL', caseRef: 'CASE-2611-09', quantity: 1, priority: 'NORMAL', dueInDays: 6, createdAtHour: 160, end: { kind: 'AT', step: 'POST', stage: 'IN_PROGRESS' } },
  { product: 'MANDIBLE', caseRef: 'CASE-2611-10', quantity: 2, priority: 'NORMAL', dueInDays: 7, createdAtHour: 180, end: { kind: 'AT', step: 'POST', stage: 'WAITING' } },
  { product: 'SPINE', caseRef: 'CASE-2611-11', quantity: 2, priority: 'URGENT', dueInDays: 1, createdAtHour: 200, end: { kind: 'AT', step: 'PRINT', stage: 'IN_PROGRESS' } },
  { product: 'ACETAB', caseRef: 'CASE-2611-12', quantity: 1, priority: 'NORMAL', dueInDays: 8, createdAtHour: 220, end: { kind: 'AT', step: 'PRINT', stage: 'IN_PROGRESS' } },
  { product: 'HEMIPELVIS', caseRef: 'CASE-2611-13', quantity: 1, priority: 'NORMAL', dueInDays: 10, createdAtHour: 240, end: { kind: 'AT', step: 'PRINT', stage: 'WAITING' } },
  { product: 'MANDIBLE', caseRef: 'CASE-2611-14', quantity: 1, priority: 'URGENT', dueInDays: 6, createdAtHour: 262, end: { kind: 'AT', step: 'DESIGN', stage: 'WAITING' } },
  // ADR-47: 2 kits need 4 rods and 8 screws. 6 screws are in stock (counted at opening), so the
  // order reserves them and makes sub-orders for 4 rods (SUB-0001) and 2 screws (SUB-0002).
  { product: 'KIT', caseRef: 'CASE-2611-15', quantity: 2, priority: 'NORMAL', dueInDays: 12, createdAtHour: 276, end: { kind: 'AT', step: 'CLEAN', stage: 'WAITING' } },
];

/**
 * Actual quantity used per unit, deterministic from the order index, so planned-vs-actual
 * variance shows up on a few steps (e.g. powder 0.65 kg vs 0.6 planned).
 */
export function actualPerUnit(orderIndex: number, step: string, resource: string, planned: number): number {
  if (step === 'PRINT' && resource === 'TI64' && orderIndex % 3 === 0) return 0.65;
  if (step === 'PRINT' && resource === 'ARGON' && orderIndex % 4 === 1) return 2.2;
  if (step === 'PRINT' && resource === 'SLM' && orderIndex % 4 === 2) return 6.5;
  if (step === 'POST' && resource === 'FURNACE' && orderIndex % 3 === 1) return 3.25;
  return planned;
}

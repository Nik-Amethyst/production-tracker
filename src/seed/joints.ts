/**
 * The "joints" demo data set (ADR-51, ADR-53): an orthopaedic joint replacement plant. Hip stems,
 * acetabular cups and knee components are machined from forged blanks, porous-coated and polished;
 * polyethylene inserts are machined from UHMWPE bar. A total knee kit is made of a femoral
 * component, a tibial tray and an insert (ADR-47).
 *
 * Same shape as the classic data (./data.ts) and replayed by the same seed.
 */
import type {
  SeedConversion, SeedCustomer, SeedLot, SeedMachine, SeedOrder, SeedProduct, SeedReceipt, SeedResource, SeedRole,
  SeedStation, SeedUom,
} from './data';
import { ACTORS } from './data';
import type { SeedDataset } from './datasets';

type S = 'ENG' | 'TURN' | 'MILL' | 'COAT' | 'POLISH' | 'MARK' | 'QC' | 'CLEAN' | 'PACK';

const UOMS: readonly SeedUom[] = [
  { code: 'kg', name: 'Kilogram', dimension: 'MASS' },
  { code: 'g', name: 'Gram', dimension: 'MASS' },
  { code: 'L', name: 'Litre', dimension: 'VOLUME' },
  { code: 'm', name: 'Metre (bar length)', dimension: 'COUNT' },
  { code: 'pcs', name: 'Pieces', dimension: 'COUNT' },
  { code: 'box', name: 'Box', dimension: 'COUNT' },
  { code: 'h', name: 'Hour', dimension: 'TIME' },
  { code: 'min', name: 'Minute', dimension: 'TIME' },
  { code: 'cycle', name: 'Cycle', dimension: 'COUNT' },
];

const CONVERSIONS: readonly SeedConversion[] = [
  { from: 'kg', to: 'g', factor: 1000 },
  { from: 'h', to: 'min', factor: 60 },
  { from: 'box', to: 'pcs', factor: 20, resource: 'TYVEK' },
];

const RESOURCES: readonly SeedResource[] = [
  { code: 'STEMFORG', name: 'Ti-6Al-4V hip stem forging', kind: 'MATERIAL', unit: 'pcs', initialStock: 14, lowStockThreshold: 4 },
  { code: 'COCRFORG', name: 'CoCrMo femoral forging', kind: 'MATERIAL', unit: 'pcs', initialStock: 8, lowStockThreshold: 3 },
  { code: 'TIBAR', name: 'Ti-6Al-4V bar Ø60 mm', kind: 'MATERIAL', unit: 'm', initialStock: 4, lowStockThreshold: 1 },
  { code: 'UHMWPE', name: 'UHMWPE bar Ø80 mm', kind: 'MATERIAL', unit: 'm', initialStock: 3, lowStockThreshold: 1, hasExpiry: true },
  { code: 'TIPOWDER', name: 'Titanium plasma-spray powder', kind: 'MATERIAL', unit: 'kg', initialStock: 6, lowStockThreshold: 2, hasExpiry: true },
  { code: 'COMPOUND', name: 'Polishing compound', kind: 'MATERIAL', unit: 'kg', initialStock: 4, lowStockThreshold: 1 },
  { code: 'TYVEK', name: 'Double sterile barrier pack', kind: 'MATERIAL', unit: 'pcs', initialStock: 60, lowStockThreshold: 15, hasExpiry: true },
  { code: 'KITBOX', name: 'Knee kit case', kind: 'MATERIAL', unit: 'pcs', initialStock: 6, lowStockThreshold: 2 },
  { code: 'LATHE', name: 'CNC turning centre', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'MILL5', name: '5-axis machining centre', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'PLASMA', name: 'Plasma-spray booth', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'POLISHER', name: 'Robotic polishing cell', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'LASER', name: 'Laser marker', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'CMM', name: 'Coordinate measuring machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'WASHER', name: 'Passivation and wash line', kind: 'MACHINE', unit: 'cycle', initialStock: null, lowStockThreshold: null },
];

const STATIONS: readonly SeedStation<S>[] = [
  {
    code: 'ENG', name: 'Engineering Release', capacity: 2, capacityMode: 'LABOUR', isInspection: false, hours: 2,
    description: 'Engineer checks the size range and drawing revision for the batch.', recipe: [],
  },
  {
    code: 'TURN', name: 'CNC Turning', capacity: 2, isInspection: false, hours: 6,
    description: 'Cups, tapers and polyethylene inserts turned on CNC lathes.',
    recipe: [['LATHE', 0.4]],
  },
  {
    code: 'MILL', name: '5-axis Machining', capacity: 2, isInspection: false, hours: 8,
    description: 'Hip stems and femoral components machined from forgings.',
    recipe: [['MILL5', 0.8]],
  },
  {
    code: 'COAT', name: 'Porous Coating', capacity: 2, isInspection: false, hours: 6,
    description: 'Titanium plasma spray on the bone-contact surfaces for ingrowth.',
    recipe: [['TIPOWDER', 0.05], ['PLASMA', 0.5]],
  },
  {
    code: 'POLISH', name: 'Polishing', capacity: 2, isInspection: false, hours: 5,
    description: 'Articulating surfaces polished to a mirror finish.',
    recipe: [['COMPOUND', 0.02], ['POLISHER', 0.6]],
  },
  {
    code: 'MARK', name: 'Laser Marking', capacity: 2, isInspection: false, hours: 1,
    description: 'Size, lot and UDI laser-marked on each part.',
    recipe: [['LASER', 0.05]],
  },
  {
    code: 'QC', name: 'Final Inspection', capacity: 2, isInspection: true, hours: 3,
    description: 'CMM check of taper, sphere and roughness; visual inspection of the coating.',
    recipe: [['CMM', 0.3]],
  },
  {
    code: 'CLEAN', name: 'Cleaning & Passivation', capacity: 2, isInspection: false, hours: 3,
    description: 'Validated wash and passivation before sterile packing.',
    recipe: [['WASHER', 1]],
  },
  {
    code: 'PACK', name: 'Sterile Packing', capacity: 2, capacityMode: 'FIXED', isInspection: false, hours: 2,
    description: 'Double sterile barrier, labelling and release (sterilised by the contract steriliser).',
    recipe: [['TYVEK', 1]],
  },
];

const TEN_YEARS = { amount: 10, unit: 'YEAR' } as const;

const PRODUCTS: readonly SeedProduct<S>[] = [
  {
    code: 'STEM', name: 'Cementless hip stem', description: 'Ti-6Al-4V femoral stem with a porous-coated proximal body.',
    route: ['ENG', 'MILL', 'COAT', 'MARK', 'QC', 'CLEAN', 'PACK'], recipe: { MILL: [['STEMFORG', 1], ['MILL5', 0.8]] },
    shelfLife: TEN_YEARS, tracking: 'SERIAL',
  },
  {
    code: 'CUP', name: 'Acetabular cup', description: 'Porous-coated titanium shell for the hip socket.',
    route: ['ENG', 'TURN', 'COAT', 'MARK', 'QC', 'CLEAN', 'PACK'], recipe: { TURN: [['TIBAR', 0.06], ['LATHE', 0.5]] },
    shelfLife: TEN_YEARS, tracking: 'SERIAL',
  },
  {
    code: 'FEMORAL', name: 'Knee femoral component', description: 'CoCrMo femoral component with a polished articulating surface.',
    route: ['ENG', 'MILL', 'POLISH', 'MARK', 'QC', 'CLEAN', 'PACK'], recipe: { MILL: [['COCRFORG', 1], ['MILL5', 1]] },
    shelfLife: TEN_YEARS, tracking: 'SERIAL',
  },
  {
    code: 'TRAY', name: 'Tibial tray', description: 'Titanium tibial baseplate; a knee kit component.',
    route: ['TURN', 'MILL', 'MARK', 'QC'], recipe: { TURN: [['TIBAR', 0.05], ['LATHE', 0.3]] },
    shelfLife: TEN_YEARS, tracking: 'LOT',
  },
  {
    code: 'INSERT', name: 'Polyethylene insert', description: 'UHMWPE tibial bearing insert; a knee kit component.',
    route: ['TURN', 'MARK', 'QC'], recipe: { TURN: [['UHMWPE', 0.03], ['LATHE', 0.25]] },
    shelfLife: { amount: 5, unit: 'YEAR' }, tracking: 'LOT',
  },
  // ADR-47: a product made of products. A kit order reserves the trays and inserts in stock and
  // makes sub-orders for the rest; the femoral component is ordered and finished on its own.
  {
    code: 'KNEEKIT', name: 'Total knee kit', description: '1 tibial tray and 1 polyethylene insert per size, packed in one case.',
    route: ['CLEAN', 'PACK'], recipe: { PACK: [['KITBOX', 1], ['TYVEK', 2], ['TRAY', 1], ['INSERT', 1]] }, shelfLife: { amount: 5, unit: 'YEAR' },
  },
];

const ROLES: readonly SeedRole<S>[] = [
  { code: 'ENGR', name: 'Manufacturing engineer', description: 'Releases batches to the floor.', stations: ['ENG'] },
  { code: 'MACH', name: 'CNC machinist', description: 'Runs the lathes and machining centres.', stations: ['TURN', 'MILL'] },
  {
    code: 'FIN', name: 'Finishing technician', description: 'Coats, polishes, marks, cleans and packs.',
    stations: ['COAT', 'POLISH', 'MARK', 'CLEAN', 'PACK'],
  },
  { code: 'QA', name: 'QA inspector', description: 'Final inspection and release.', stations: ['QC', 'PACK'] },
];

const LABOUR: readonly { name: string; role: string }[] = [
  { name: 'Wichai', role: 'ENGR' }, { name: 'Pimchanok', role: 'ENGR' },
  { name: 'Anan', role: 'MACH' }, { name: 'Thanawat', role: 'MACH' }, { name: 'Somsak', role: 'MACH' },
  { name: 'Duangjai', role: 'FIN' }, { name: 'Prasert', role: 'FIN' }, { name: 'Kanya', role: 'FIN' },
  { name: 'Ploypailin', role: 'QA' }, { name: 'Surachai', role: 'QA' },
];

const MACHINES: readonly SeedMachine<S>[] = [
  { code: 'LATHE-01', name: 'Turning centre A', type: 'LATHE', station: 'TURN' },
  { code: 'LATHE-02', name: 'Turning centre B', type: 'LATHE', station: 'TURN' },
  { code: 'MC5-01', name: '5-axis centre 1', type: 'MILL5', station: 'MILL' },
  { code: 'MC5-02', name: '5-axis centre 2', type: 'MILL5', station: 'MILL' },
  { code: 'PS-01', name: 'Plasma booth A', type: 'PLASMA', station: 'COAT' },
  { code: 'PS-02', name: 'Plasma booth B', type: 'PLASMA', station: 'COAT' },
  { code: 'POL-01', name: 'Polishing robot 1', type: 'POLISHER', station: 'POLISH' },
  { code: 'POL-02', name: 'Polishing robot 2', type: 'POLISHER', station: 'POLISH' },
  { code: 'LM-01', name: 'Fibre laser marker A', type: 'LASER', station: 'MARK' },
  { code: 'LM-02', name: 'Fibre laser marker B', type: 'LASER', station: 'MARK' },
  { code: 'CMM-01', name: 'Bridge CMM', type: 'CMM', station: 'QC' },
  { code: 'CMM-02', name: 'Roughness and form tester', type: 'CMM', station: 'QC' },
  { code: 'WASH-01', name: 'Wash line 1', type: 'WASHER', station: 'CLEAN' },
  { code: 'WASH-02', name: 'Wash line 2', type: 'WASHER', station: 'CLEAN' },
];

/** Fictional hospitals and a distributor. Rama Orthopaedic Hospital is the demo customer account's. */
const CUSTOMERS: readonly SeedCustomer[] = [
  { code: 'ROH', name: 'Rama Orthopaedic Hospital', contactName: 'Dr. Mali', phone: '02 555 0301', email: 'or@ramaortho.example', address: '270 Rama VI Road, Bangkok' },
  { code: 'NBH', name: 'Nonthaburi Bone & Joint', contactName: 'Dr. Krit', phone: '02 555 0302', email: 'joints@nbbone.example', address: '9 Tiwanon Road, Nonthaburi' },
  { code: 'HYH', name: 'Hat Yai Hospital', contactName: 'Dr. Nida', phone: '074 555 0303', email: 'ortho@hatyaihosp.example', address: '182 Ratthakan Road, Hat Yai' },
  { code: 'SEAD', name: 'SEA Ortho Distribution', contactName: 'Khun Pete', phone: '02 555 0304', email: 'orders@seaortho.example', address: '88 Bangna Industrial Estate, Samut Prakan' },
];

/** Opening stock (PR-0001). 4 polyethylene inserts were counted on the shelf (ADR-47). */
const OPENING_LOTS: readonly SeedLot[] = [
  { resource: 'STEMFORG', lot: 'SF-2611-A', quantity: 14 },
  { resource: 'COCRFORG', lot: 'CF-2611-A', quantity: 8 },
  { resource: 'TIBAR', lot: 'TB-2611-A', quantity: 4 },
  { resource: 'UHMWPE', lot: 'PE-2611-A', quantity: 3, expiresInDays: 900 },
  { resource: 'TIPOWDER', lot: 'TP-2611-A', quantity: 6, expiresInDays: 25 },
  { resource: 'COMPOUND', lot: 'PC-2611-A', quantity: 4 },
  { resource: 'TYVEK', lot: 'TY-2611-A', quantity: 60, expiresInDays: 400 },
  { resource: 'KITBOX', lot: 'KB-2611-A', quantity: 6 },
  { resource: 'INSERT', lot: 'LOT-INSERT-2610-01', quantity: 4 },
];

const RECEIPTS: readonly SeedReceipt[] = [
  {
    supplier: 'Thai Precision Forge', supplierRef: 'INV-30417', note: 'Hip stem forgings', daysAgo: 6,
    lines: [{ resource: 'STEMFORG', quantity: 6, unit: 'pcs', lot: 'SF-2611-B' }],
  },
  {
    supplier: 'CoCr Alloys Asia', supplierRef: '', note: 'Femoral forgings on order: post when they arrive', daysAgo: null,
    lines: [{ resource: 'COCRFORG', quantity: 10, unit: 'pcs', lot: 'CF-2612-A' }],
  },
];

export const POLISH_REASON = 'Scratch on the articulating surface under 10× magnification';

/**
 * 13 orders. CO-0001 (stem + cup) shipped; CO-0002 (stem + cup) ready to ship; CO-0003 (a revision
 * case: the cup is finished, the femoral component went back to polishing). A knee kit order makes sub-orders for trays and inserts.
 */
const ORDERS: readonly SeedOrder<S>[] = [
  { product: 'STEM', customer: 'ROH', customerOrder: 'shipped', caseRef: 'THA-2611-01', quantity: 1, priority: 'NORMAL', dueInDays: -4, createdAtHour: 2, end: { kind: 'COMPLETED' } },
  { product: 'CUP', customer: 'ROH', customerOrder: 'shipped', caseRef: 'THA-2611-01', quantity: 1, priority: 'NORMAL', dueInDays: -4, createdAtHour: 2, end: { kind: 'COMPLETED' } },
  { product: 'STEM', customer: 'SEAD', caseRef: 'STOCK-2611-03', quantity: 4, priority: 'NORMAL', dueInDays: -2, createdAtHour: 20, end: { kind: 'COMPLETED' } },
  {
    product: 'FEMORAL', customer: 'NBH', caseRef: 'TKA-2611-04', quantity: 1, priority: 'NORMAL', dueInDays: 3, createdAtHour: 40,
    end: { kind: 'CANCELLED', step: 'MILL', reason: 'Surgery moved to another hospital' },
  },
  { product: 'STEM', customer: 'HYH', customerOrder: 'ready', caseRef: 'THA-2611-05', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 60, end: { kind: 'COMPLETED' } },
  { product: 'CUP', customer: 'HYH', customerOrder: 'ready', caseRef: 'THA-2611-05', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 60, end: { kind: 'COMPLETED' } },
  {
    product: 'CUP', customer: 'ROH', customerOrder: 'part', caseRef: 'REV-2611-07', quantity: 1, priority: 'URGENT', dueInDays: 1, createdAtHour: 90,
    end: { kind: 'COMPLETED' },
  },
  {
    product: 'FEMORAL', customer: 'ROH', customerOrder: 'part', caseRef: 'REV-2611-07', quantity: 1, priority: 'URGENT', dueInDays: 1, createdAtHour: 90,
    end: { kind: 'AT', step: 'QC', stage: 'WAITING' }, rework: { to: 'POLISH', reason: POLISH_REASON },
  },
  { product: 'CUP', customer: 'SEAD', caseRef: 'STOCK-2611-09', quantity: 6, priority: 'NORMAL', dueInDays: -1, createdAtHour: 150, end: { kind: 'AT', step: 'MARK', stage: 'WAITING' } },
  { product: 'STEM', customer: 'NBH', caseRef: 'THA-2611-10', quantity: 2, priority: 'NORMAL', dueInDays: 1, createdAtHour: 220, end: { kind: 'AT', step: 'COAT', stage: 'IN_PROGRESS' } },
  // 2 kits need 2 trays and 2 inserts: the inserts are on the shelf, the trays are made (SUB-0001).
  { product: 'KNEEKIT', customer: 'SEAD', caseRef: 'STOCK-2611-11', quantity: 2, priority: 'NORMAL', dueInDays: 10, createdAtHour: 240, end: { kind: 'AT', step: 'CLEAN', stage: 'WAITING' } },
  // Short of CoCr forgings until the draft receipt is posted.
  { product: 'FEMORAL', customer: 'HYH', caseRef: 'TKA-2611-12', quantity: 8, priority: 'NORMAL', dueInDays: 8, createdAtHour: 262, end: { kind: 'AT', step: 'ENG', stage: 'WAITING' } },
  { product: 'STEM', customer: 'ROH', caseRef: 'THA-2611-13', quantity: 1, priority: 'URGENT', dueInDays: 4, createdAtHour: 272, end: { kind: 'AT', step: 'MILL', stage: 'IN_PROGRESS' } },
];

function actualPerUnit(orderIndex: number, step: string, resource: string, planned: number): number {
  if (step === 'MILL' && resource === 'MILL5' && orderIndex % 3 === 0) return planned + 0.2;
  if (step === 'POLISH' && resource === 'POLISHER' && orderIndex % 2 === 1) return planned + 0.15;
  return planned;
}

export const JOINTS: SeedDataset = {
  uoms: UOMS, conversions: CONVERSIONS, resources: RESOURCES, stations: STATIONS, products: PRODUCTS,
  roles: ROLES, labour: LABOUR, machines: MACHINES, customers: CUSTOMERS, demoCustomer: 'ROH',
  openingLots: OPENING_LOTS, receipts: RECEIPTS, orders: ORDERS,
  shipments: [{ customerOrder: 'shipped', reference: 'DHL Medical 4471 2611 08', afterHours: 3 }],
  actors: ACTORS, actualPerUnit,
};

/**
 * The "guides" demo data set (ADR-51, ADR-53): a point-of-care 3D printing lab making
 * patient-specific surgical guides and anatomical models from CT scans. Guides are SLS-printed in
 * PA12 nylon and sterilised; models are printed in colour resin and are not sterile. Short routes,
 * many small urgent orders and one printer per material make capacity the constraint.
 *
 * Same shape as the classic data (./data.ts) and replayed by the same seed.
 */
import type {
  SeedConversion, SeedCustomer, SeedLot, SeedMachine, SeedOrder, SeedProduct, SeedReceipt, SeedResource, SeedRole,
  SeedStation, SeedUom,
} from './data';
import { ACTORS } from './data';
import type { SeedDataset } from './datasets';

type S = 'SEG' | 'DESIGN' | 'SLS' | 'RESIN' | 'DEPOWDER' | 'QC' | 'STERI' | 'PACK';

const UOMS: readonly SeedUom[] = [
  { code: 'kg', name: 'Kilogram', dimension: 'MASS' },
  { code: 'g', name: 'Gram', dimension: 'MASS' },
  { code: 'L', name: 'Litre', dimension: 'VOLUME' },
  { code: 'mL', name: 'Millilitre', dimension: 'VOLUME' },
  { code: 'pcs', name: 'Pieces', dimension: 'COUNT' },
  { code: 'box', name: 'Box', dimension: 'COUNT' },
  { code: 'h', name: 'Hour', dimension: 'TIME' },
  { code: 'min', name: 'Minute', dimension: 'TIME' },
  { code: 'cycle', name: 'Cycle', dimension: 'COUNT' },
];

const CONVERSIONS: readonly SeedConversion[] = [
  { from: 'kg', to: 'g', factor: 1000 },
  { from: 'L', to: 'mL', factor: 1000 },
  { from: 'h', to: 'min', factor: 60 },
  { from: 'box', to: 'pcs', factor: 25, resource: 'POUCH' },
];

const RESOURCES: readonly SeedResource[] = [
  { code: 'PA12', name: 'PA12 nylon powder', kind: 'MATERIAL', unit: 'kg', initialStock: 3, lowStockThreshold: 2, hasExpiry: true },
  { code: 'CRESIN', name: 'Colour model resin', kind: 'MATERIAL', unit: 'L', initialStock: 2, lowStockThreshold: 0.5, hasExpiry: true },
  { code: 'BEAD', name: 'Glass bead media', kind: 'MATERIAL', unit: 'kg', initialStock: 5, lowStockThreshold: 1 },
  { code: 'POUCH', name: 'Sterilisation pouch', kind: 'MATERIAL', unit: 'pcs', initialStock: 50, lowStockThreshold: 15, hasExpiry: true },
  { code: 'BAG', name: 'Model bag and label', kind: 'MATERIAL', unit: 'pcs', initialStock: 40, lowStockThreshold: 10 },
  { code: 'SLSP', name: 'SLS printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'POLYJET', name: 'Colour resin printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'BLASTER', name: 'Bead-blast station', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'SCAN', name: '3D scanner', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'AUTOCLAVE', name: 'Autoclave cycle', kind: 'MACHINE', unit: 'cycle', initialStock: null, lowStockThreshold: null },
];

const STATIONS: readonly SeedStation<S>[] = [
  {
    code: 'SEG', name: 'CT Segmentation', capacity: 2, capacityMode: 'LABOUR', isInspection: false, hours: 2,
    description: 'Bone segmented from the patient CT into a 3D model.', recipe: [],
  },
  {
    code: 'DESIGN', name: 'Guide Design', capacity: 2, capacityMode: 'LABOUR', isInspection: false, hours: 3,
    description: 'Engineer designs the guide with the surgeon\'s plan (cut planes, drill axes).', recipe: [],
  },
  {
    code: 'SLS', name: 'SLS Printing (PA12)', capacity: 1, isInspection: false, hours: 12,
    description: 'Guides printed in PA12 nylon; one build holds several guides.',
    recipe: [['PA12', 0.15], ['SLSP', 3]],
  },
  {
    code: 'RESIN', name: 'Colour Model Printing', capacity: 1, isInspection: false, hours: 8,
    description: 'Anatomical models printed in colour resin for planning and teaching.',
    recipe: [['CRESIN', 0.2], ['POLYJET', 4]],
  },
  {
    code: 'DEPOWDER', name: 'Depowdering & Blasting', capacity: 2, isInspection: false, hours: 1,
    description: 'Loose powder removed and surfaces bead-blasted.',
    recipe: [['BEAD', 0.05], ['BLASTER', 0.2]],
  },
  {
    code: 'QC', name: 'Fit Check', capacity: 2, isInspection: true, hours: 1,
    description: 'Guide scanned and fitted on a printed bone model; slot and hole positions checked.',
    recipe: [['SCAN', 0.2]],
  },
  {
    code: 'STERI', name: 'Sterilisation', capacity: 1, isInspection: false, hours: 3,
    description: 'Steam sterilisation in pouches (guides only).',
    recipe: [['POUCH', 1], ['AUTOCLAVE', 1]],
  },
  {
    code: 'PACK', name: 'Labelling & Dispatch', capacity: 3, capacityMode: 'UNLIMITED', isInspection: false, hours: 1,
    description: 'Case label, instructions for use and courier booking.',
    recipe: [],
  },
];

const PRODUCTS: readonly SeedProduct<S>[] = [
  {
    code: 'KNEE', name: 'Knee cutting guide', description: 'Patient-specific femoral and tibial cutting guide pair.',
    route: ['SEG', 'DESIGN', 'SLS', 'DEPOWDER', 'QC', 'STERI', 'PACK'],
    shelfLife: { amount: 6, unit: 'MONTH' }, tracking: 'SERIAL',
  },
  {
    code: 'SPINE', name: 'Pedicle screw guide', description: 'Drill guide for pedicle screws, one per vertebral level.',
    route: ['SEG', 'DESIGN', 'SLS', 'DEPOWDER', 'QC', 'STERI', 'PACK'], recipe: { SLS: [['PA12', 0.05], ['SLSP', 1]] },
    shelfLife: { amount: 6, unit: 'MONTH' }, tracking: 'SERIAL',
  },
  {
    code: 'OSTEO', name: 'Jaw osteotomy guide', description: 'Cutting guide for mandible reconstruction with a fibula flap.',
    route: ['SEG', 'DESIGN', 'SLS', 'DEPOWDER', 'QC', 'STERI', 'PACK'], recipe: { SLS: [['PA12', 0.08], ['SLSP', 2]] },
    shelfLife: { amount: 6, unit: 'MONTH' }, tracking: 'SERIAL',
  },
  {
    code: 'MODEL', name: 'Anatomical model', description: 'Colour model of the patient\'s anatomy for planning; not sterile.',
    route: ['SEG', 'RESIN', 'QC', 'PACK'], recipe: { PACK: [['BAG', 1]] },
  },
];

const ROLES: readonly SeedRole<S>[] = [
  { code: 'IMG', name: 'Imaging specialist', description: 'Segments CT and MRI scans.', stations: ['SEG'] },
  { code: 'BME', name: 'Biomedical engineer', description: 'Designs guides with the surgeon.', stations: ['SEG', 'DESIGN'] },
  {
    code: 'TECH', name: 'Print technician', description: 'Runs the printers, post-processing and sterilisation.',
    stations: ['SLS', 'RESIN', 'DEPOWDER', 'STERI', 'PACK'],
  },
  { code: 'QA', name: 'QA inspector', description: 'Checks fit and releases guides.', stations: ['QC', 'PACK'] },
];

const LABOUR: readonly { name: string; role: string }[] = [
  { name: 'Natcha', role: 'IMG' },
  { name: 'Teerapat', role: 'BME' }, { name: 'Arisa', role: 'BME' },
  { name: 'Mongkol', role: 'TECH' }, { name: 'Jiraporn', role: 'TECH' },
  { name: 'Weerachai', role: 'QA' },
];

const MACHINES: readonly SeedMachine<S>[] = [
  { code: 'SLS-01', name: 'Nylon printer', type: 'SLSP', station: 'SLS' },
  { code: 'CJ-01', name: 'Colour resin printer', type: 'POLYJET', station: 'RESIN' },
  { code: 'BL-01', name: 'Bead-blast cabinet 1', type: 'BLASTER', station: 'DEPOWDER' },
  { code: 'BL-02', name: 'Bead-blast cabinet 2', type: 'BLASTER', station: 'DEPOWDER' },
  { code: 'SC-01', name: 'Blue-light scanner', type: 'SCAN', station: 'QC' },
  { code: 'SC-02', name: 'Desktop scanner', type: 'SCAN', station: 'QC' },
  { code: 'AC-01', name: 'Steam autoclave', type: 'AUTOCLAVE', station: 'STERI' },
];

/** Fictional hospitals. Siriraj-style names avoided; Chao Phraya Medical Centre is the demo customer's. */
const CUSTOMERS: readonly SeedCustomer[] = [
  { code: 'CPMC', name: 'Chao Phraya Medical Centre', contactName: 'Dr. Mali', phone: '02 555 0401', email: 'surgery@cpmc.example', address: '5 Charoen Krung Road, Bangkok' },
  { code: 'NRH', name: 'Nakhon Ratchasima Hospital', contactName: 'Dr. Arm', phone: '044 555 0402', email: 'ortho@nrhosp.example', address: '49 Mittraphap Road, Nakhon Ratchasima' },
  { code: 'UBU', name: 'Ubon University Hospital', contactName: 'Dr. Ploy', phone: '045 555 0403', email: 'maxfac@ubuhosp.example', address: '85 Sathonlamak Road, Ubon Ratchathani' },
];

/** Opening stock (PR-0001). The PA12 lot expires in 10 days. */
const OPENING_LOTS: readonly SeedLot[] = [
  { resource: 'PA12', lot: 'PA-2611-A', quantity: 3, expiresInDays: 10 },
  { resource: 'CRESIN', lot: 'CR-2611-A', quantity: 2, expiresInDays: 200 },
  { resource: 'BEAD', lot: 'GB-2611-A', quantity: 5 },
  { resource: 'POUCH', lot: 'SP-2611-A', quantity: 50, expiresInDays: 300 },
  { resource: 'BAG', lot: 'MB-2611-A', quantity: 40 },
];

const RECEIPTS: readonly SeedReceipt[] = [
  {
    supplier: 'Polymer Print Supply', supplierRef: 'INV-7120', note: 'Colour resin top-up', daysAgo: 5,
    lines: [{ resource: 'CRESIN', quantity: 1, unit: 'L', lot: 'CR-2611-B', expiresInDays: 220 }],
  },
  {
    supplier: 'Polymer Print Supply', supplierRef: '', note: 'Fresh PA12 on order: post when it arrives', daysAgo: null,
    lines: [{ resource: 'PA12', quantity: 10, unit: 'kg', lot: 'PA-2612-A', expiresInDays: 180 }],
  },
];

export const FIT_REASON = 'Guide rocks on the bone model: contact surface 0.8 mm off';

/**
 * 12 orders. CO-0001 (knee guide + model) shipped; CO-0002 (jaw guide + model) ready to ship.
 * One spine guide failed its fit check and was designed again.
 */
const ORDERS: readonly SeedOrder<S>[] = [
  { product: 'KNEE', customer: 'CPMC', customerOrder: 'shipped', caseRef: 'TKA-PT-0101', quantity: 1, priority: 'NORMAL', dueInDays: -5, createdAtHour: 2, end: { kind: 'COMPLETED' } },
  { product: 'MODEL', customer: 'CPMC', customerOrder: 'shipped', caseRef: 'TKA-PT-0101', quantity: 1, priority: 'NORMAL', dueInDays: -5, createdAtHour: 2, end: { kind: 'COMPLETED' } },
  { product: 'SPINE', customer: 'NRH', caseRef: 'SP-PT-0103', quantity: 4, priority: 'URGENT', dueInDays: -3, createdAtHour: 30, end: { kind: 'COMPLETED' } },
  {
    product: 'KNEE', customer: 'NRH', caseRef: 'TKA-PT-0104', quantity: 1, priority: 'NORMAL', dueInDays: 1, createdAtHour: 50,
    end: { kind: 'CANCELLED', step: 'DESIGN', reason: 'Surgeon switched to a conventional instrument set' },
  },
  { product: 'OSTEO', customer: 'UBU', customerOrder: 'ready', caseRef: 'MX-PT-0105', quantity: 1, priority: 'URGENT', dueInDays: 1, createdAtHour: 80, end: { kind: 'COMPLETED' } },
  { product: 'MODEL', customer: 'UBU', customerOrder: 'ready', caseRef: 'MX-PT-0105', quantity: 1, priority: 'URGENT', dueInDays: 1, createdAtHour: 80, end: { kind: 'COMPLETED' } },
  {
    product: 'SPINE', customer: 'CPMC', caseRef: 'SP-PT-0107', quantity: 3, priority: 'URGENT', dueInDays: 0, createdAtHour: 120,
    end: { kind: 'AT', step: 'SLS', stage: 'WAITING' }, rework: { to: 'DESIGN', reason: FIT_REASON },
  },
  { product: 'MODEL', customer: 'NRH', caseRef: 'TKA-PT-0108', quantity: 2, priority: 'NORMAL', dueInDays: -1, createdAtHour: 170, end: { kind: 'AT', step: 'QC', stage: 'WAITING' } },
  { product: 'KNEE', customer: 'UBU', caseRef: 'TKA-PT-0109', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 230, end: { kind: 'AT', step: 'SLS', stage: 'IN_PROGRESS' } },
  { product: 'OSTEO', customer: 'CPMC', caseRef: 'MX-PT-0110', quantity: 1, priority: 'NORMAL', dueInDays: 5, createdAtHour: 260, end: { kind: 'AT', step: 'DESIGN', stage: 'IN_PROGRESS' } },
  // Practice guides for a surgeons' training course: more PA12 than is left until the draft receipt is posted.
  { product: 'KNEE', customer: 'NRH', caseRef: 'COURSE-2612', quantity: 20, priority: 'NORMAL', dueInDays: 9, createdAtHour: 268, end: { kind: 'AT', step: 'SEG', stage: 'WAITING' } },
  { product: 'MODEL', customer: 'UBU', caseRef: 'MX-PT-0112', quantity: 1, priority: 'NORMAL', dueInDays: 3, createdAtHour: 274, end: { kind: 'AT', step: 'RESIN', stage: 'IN_PROGRESS' } },
];

function actualPerUnit(orderIndex: number, step: string, resource: string, planned: number): number {
  if (step === 'SLS' && resource === 'SLSP' && orderIndex % 2 === 0) return planned + 0.5;
  if (step === 'RESIN' && resource === 'CRESIN' && orderIndex % 3 === 1) return planned + 0.03;
  return planned;
}

export const GUIDES: SeedDataset = {
  uoms: UOMS, conversions: CONVERSIONS, resources: RESOURCES, stations: STATIONS, products: PRODUCTS,
  roles: ROLES, labour: LABOUR, machines: MACHINES, customers: CUSTOMERS, demoCustomer: 'CPMC',
  openingLots: OPENING_LOTS, receipts: RECEIPTS, orders: ORDERS,
  shipments: [{ customerOrder: 'shipped', reference: 'Flash Express TH-2611-5521', afterHours: 2 }],
  actors: ACTORS, actualPerUnit,
};

/**
 * The "dental" demo data set (ADR-51): a dental implant and restoration lab. Standard implant
 * fixtures are Swiss-turned from titanium bar and lot-tracked; abutments, zirconia crowns and
 * bridges are patient-specific and serial-tracked; surgical guides are SLA resin prints; an
 * implant kit is made of fixtures, cover screws and healing abutments (ADR-47).
 *
 * Same shape as the classic data (./data.ts) and replayed by the same seed, so the ledger, events
 * and device history are built by the module commands.
 */
import type {
  SeedConversion, SeedCustomer, SeedLot, SeedMachine, SeedOrder, SeedProduct, SeedReceipt, SeedResource, SeedRole,
  SeedStation, SeedUom,
} from './data';
import { ACTORS } from './data';
import type { SeedDataset } from './datasets';

type S = 'CAD' | 'SWISS' | 'MILL' | 'PRINT' | 'SINTER' | 'SURF' | 'QC' | 'CLEAN' | 'PACK';

const UOMS: readonly SeedUom[] = [
  { code: 'kg', name: 'Kilogram', dimension: 'MASS' },
  { code: 'g', name: 'Gram', dimension: 'MASS' },
  { code: 'L', name: 'Litre', dimension: 'VOLUME' },
  { code: 'mL', name: 'Millilitre', dimension: 'VOLUME' },
  { code: 'm', name: 'Metre (bar length)', dimension: 'COUNT' },
  { code: 'bar', name: 'Bar (3 m)', dimension: 'COUNT' },
  { code: 'disc', name: 'Disc', dimension: 'COUNT' },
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
  { from: 'bar', to: 'm', factor: 3, resource: 'TIBAR' },
  { from: 'box', to: 'pcs', factor: 50, resource: 'POUCH' },
];

const RESOURCES: readonly SeedResource[] = [
  { code: 'TIBAR', name: 'Ti-6Al-4V ELI bar Ø5 mm', kind: 'MATERIAL', unit: 'm', initialStock: 3, lowStockThreshold: 2 },
  { code: 'TIBLANK', name: 'Titanium abutment blank', kind: 'MATERIAL', unit: 'pcs', initialStock: 12, lowStockThreshold: 5 },
  { code: 'ZRDISC', name: 'Zirconia disc 98 mm', kind: 'MATERIAL', unit: 'disc', initialStock: 3, lowStockThreshold: 1, hasExpiry: true },
  { code: 'RESIN', name: 'Surgical guide resin', kind: 'MATERIAL', unit: 'L', initialStock: 1, lowStockThreshold: 0.3, hasExpiry: true },
  { code: 'GRIT', name: 'Alumina blasting grit', kind: 'MATERIAL', unit: 'kg', initialStock: 10, lowStockThreshold: 2 },
  { code: 'POUCH', name: 'Sterile blister pack', kind: 'MATERIAL', unit: 'pcs', initialStock: 170, lowStockThreshold: 30, hasExpiry: true },
  { code: 'TRAY', name: 'Implant kit tray', kind: 'MATERIAL', unit: 'pcs', initialStock: 10, lowStockThreshold: 3 },
  { code: 'LATHE', name: 'Swiss-type lathe', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'MILL', name: '5-axis dental mill', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'SLA', name: 'SLA resin printer', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'SINTERF', name: 'Sintering furnace', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'BLAST', name: 'Grit-blast cabinet', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'VMM', name: 'Optical measuring machine', kind: 'MACHINE', unit: 'h', initialStock: null, lowStockThreshold: null },
  { code: 'AUTOCLAVE', name: 'Autoclave cycle', kind: 'MACHINE', unit: 'cycle', initialStock: null, lowStockThreshold: null },
];

const STATIONS: readonly SeedStation<S>[] = [
  {
    code: 'CAD', name: 'Digital Design (CAD)', capacity: 2, capacityMode: 'LABOUR', isInspection: false, hours: 3,
    description: 'Designer plans the restoration from the intraoral scan and CBCT data.', recipe: [],
  },
  {
    code: 'SWISS', name: 'Swiss Turning', capacity: 2, isInspection: false, hours: 6,
    description: 'Fixtures and screws turned from titanium bar on a Swiss-type lathe.',
    recipe: [['TIBAR', 0.02], ['LATHE', 0.1]],
  },
  {
    code: 'MILL', name: '5-axis Milling', capacity: 2, isInspection: false, hours: 4,
    description: 'Abutments milled from titanium blanks; crowns and bridges from zirconia discs.',
    recipe: [['MILL', 0.75]],
  },
  {
    code: 'PRINT', name: 'Guide Printing (SLA)', capacity: 1, isInspection: false, hours: 5,
    description: 'Surgical guides printed in biocompatible resin, then UV post-cured.',
    recipe: [['RESIN', 0.08], ['SLA', 2]],
  },
  {
    code: 'SINTER', name: 'Zirconia Sintering', capacity: 2, isInspection: false, hours: 8,
    description: 'Milled zirconia sintered to full density.',
    recipe: [['SINTERF', 4]],
  },
  {
    code: 'SURF', name: 'Surface Treatment', capacity: 1, isInspection: false, hours: 2,
    description: 'Grit-blasting and acid etching of the implant thread surface.',
    recipe: [['GRIT', 0.01], ['BLAST', 0.05]],
  },
  {
    code: 'QC', name: 'Quality Inspection', capacity: 2, isInspection: true, hours: 2,
    description: 'Thread, connection and margin check on the optical measuring machine.',
    recipe: [['VMM', 0.1]],
  },
  {
    code: 'CLEAN', name: 'Cleaning & Sterilisation', capacity: 2, isInspection: false, hours: 3,
    description: 'Ultrasonic cleaning and a validated autoclave cycle.',
    recipe: [['AUTOCLAVE', 1]],
  },
  {
    code: 'PACK', name: 'Packaging & Labelling', capacity: 2, capacityMode: 'FIXED', isInspection: false, hours: 1,
    description: 'Sterile blister packing, UDI labelling and release.',
    recipe: [['POUCH', 1]],
  },
];

const FIVE_YEARS = { amount: 5, unit: 'YEAR' } as const;

const PRODUCTS: readonly SeedProduct<S>[] = [
  {
    code: 'FIXTURE', name: 'Implant fixture Ø4.1 × 10 mm', description: 'Standard titanium dental implant fixture; also a kit component.',
    route: ['SWISS', 'SURF', 'QC', 'CLEAN', 'PACK'], shelfLife: FIVE_YEARS,
  },
  {
    code: 'ABUT', name: 'Custom abutment', description: 'Patient-specific titanium abutment milled from a blank.',
    route: ['CAD', 'MILL', 'QC', 'CLEAN', 'PACK'], recipe: { MILL: [['TIBLANK', 1], ['MILL', 0.75]] },
    shelfLife: FIVE_YEARS, tracking: 'SERIAL',
  },
  {
    code: 'CROWN', name: 'Zirconia crown', description: 'Patient-specific monolithic zirconia crown.',
    route: ['CAD', 'MILL', 'SINTER', 'QC', 'PACK'], recipe: { MILL: [['ZRDISC', 0.25], ['MILL', 0.5]] },
    tracking: 'SERIAL',
  },
  {
    code: 'BRIDGE', name: 'Zirconia bridge (3-unit)', description: 'Patient-specific three-unit zirconia bridge.',
    route: ['CAD', 'MILL', 'SINTER', 'QC', 'PACK'], recipe: { MILL: [['ZRDISC', 0.6], ['MILL', 1.2]], SINTER: [['SINTERF', 6]] },
    tracking: 'SERIAL',
  },
  {
    code: 'GUIDE', name: 'Surgical drill guide', description: 'Tooth-supported resin guide for guided implant placement.',
    route: ['CAD', 'PRINT', 'QC', 'CLEAN', 'PACK'],
    // A resin guide is used within weeks of printing.
    shelfLife: { amount: 3, unit: 'MONTH' },
  },
  {
    code: 'COVER', name: 'Cover screw', description: 'Titanium cover screw; a kit component.',
    route: ['SWISS', 'QC'], recipe: { SWISS: [['TIBAR', 0.008], ['LATHE', 0.05]] }, shelfLife: FIVE_YEARS,
  },
  {
    code: 'HEAL', name: 'Healing abutment', description: 'Titanium healing abutment; a kit component.',
    route: ['SWISS', 'QC'], recipe: { SWISS: [['TIBAR', 0.012], ['LATHE', 0.06]] }, shelfLife: FIVE_YEARS,
  },
  // ADR-47: a product made of products. An order of kits reserves the fixtures, cover screws and
  // healing abutments in stock and makes sub-orders for the rest.
  {
    code: 'KIT', name: 'Four-implant surgical kit', description: '4 implant fixtures, 4 cover screws and 4 healing abutments in one sterile tray.',
    route: ['CLEAN', 'PACK'], recipe: { PACK: [['TRAY', 1], ['FIXTURE', 4], ['COVER', 4], ['HEAL', 4]] }, shelfLife: FIVE_YEARS,
  },
];

const ROLES: readonly SeedRole<S>[] = [
  { code: 'DES', name: 'Dental CAD designer', description: 'Designs restorations and guides from scans.', stations: ['CAD'] },
  { code: 'MACH', name: 'Machinist', description: 'Runs the Swiss lathes, mills and the blast cabinet.', stations: ['SWISS', 'MILL', 'SURF'] },
  {
    code: 'TECH', name: 'Lab technician', description: 'Prints guides, sinters zirconia, cleans and packs.',
    stations: ['PRINT', 'SINTER', 'SURF', 'CLEAN', 'PACK'],
  },
  { code: 'QA', name: 'QA inspector', description: 'Inspects parts and releases lots.', stations: ['QC', 'PACK'] },
];

const LABOUR: readonly { name: string; role: string }[] = [
  { name: 'Ratchanee', role: 'DES' }, { name: 'Kittipong', role: 'DES' },
  { name: 'Chatchai', role: 'MACH' }, { name: 'Supaporn', role: 'MACH' }, { name: 'Boonmee', role: 'MACH' },
  { name: 'Orawan', role: 'TECH' }, { name: 'Jakkrit', role: 'TECH' }, { name: 'Siriporn', role: 'TECH' },
  { name: 'Nattaya', role: 'QA' }, { name: 'Pongsak', role: 'QA' },
];

/** One machine per unit of capacity at each MACHINES station; MILL-03 is a spare at no station. */
const MACHINES: readonly SeedMachine<S>[] = [
  { code: 'LATHE-01', name: 'Swiss lathe A', type: 'LATHE', station: 'SWISS' },
  { code: 'LATHE-02', name: 'Swiss lathe B', type: 'LATHE', station: 'SWISS' },
  { code: 'MILL-01', name: 'Wet mill', type: 'MILL', station: 'MILL' },
  { code: 'MILL-02', name: 'Dry mill', type: 'MILL', station: 'MILL' },
  { code: 'MILL-03', name: 'Spare mill', type: 'MILL', station: null },
  { code: 'SLA-01', name: 'Resin printer', type: 'SLA', station: 'PRINT' },
  { code: 'SINT-01', name: 'Sintering furnace 1', type: 'SINTERF', station: 'SINTER' },
  { code: 'SINT-02', name: 'Sintering furnace 2', type: 'SINTERF', station: 'SINTER' },
  { code: 'BLAST-01', name: 'Blast cabinet', type: 'BLAST', station: 'SURF' },
  { code: 'VMM-01', name: 'Vision measuring machine', type: 'VMM', station: 'QC' },
  { code: 'VMM-02', name: 'Optical scanner', type: 'VMM', station: 'QC' },
  { code: 'AC-01', name: 'Autoclave 1', type: 'AUTOCLAVE', station: 'CLEAN' },
  { code: 'AC-02', name: 'Autoclave 2', type: 'AUTOCLAVE', station: 'CLEAN' },
];

/** Fictional clinics and a lab. Bangna Dental Clinic is the demo customer account's (Dr. Mali). */
const CUSTOMERS: readonly SeedCustomer[] = [
  { code: 'BDC', name: 'Bangna Dental Clinic', contactName: 'Dr. Mali', phone: '02 555 0201', email: 'implants@bangnadental.example', address: '77 Bangna-Trad Road, Bangkok' },
  { code: 'SSD', name: 'Silom Smile Dental', contactName: 'Dr. Ton', phone: '02 555 0202', email: 'lab@silomsmile.example', address: '18 Silom Road, Bangkok' },
  { code: 'CMDH', name: 'Chiang Mai Dental Hospital', contactName: 'Dr. Fon', phone: '053 555 0203', email: 'prosth@cmdental.example', address: '3 Nimman Road, Chiang Mai' },
  { code: 'PKI', name: 'Phuket Implant Centre', contactName: 'Dr. Beam', phone: '076 555 0204', email: 'cases@phuketimplant.example', address: '120 Patak Road, Phuket' },
  { code: 'KKDL', name: 'Khon Kaen Dental Lab', contactName: 'Khun Nui', phone: '043 555 0205', email: 'orders@kkdentallab.example', address: '45 Mittraphap Road, Khon Kaen' },
];

/**
 * Opening stock (PR-0001). RS-2611-A runs out soon; PO-2609-X expired 5 days ago, so what is
 * left of it is blocked. 10 fixtures and 2 cover screws were counted on the shelf (ADR-47).
 */
const OPENING_LOTS: readonly SeedLot[] = [
  { resource: 'TIBAR', lot: 'TIB-2611-A', quantity: 3 },
  { resource: 'TIBLANK', lot: 'TBL-2611-A', quantity: 12 },
  { resource: 'ZRDISC', lot: 'ZR-2611-A', quantity: 3, expiresInDays: 700 },
  { resource: 'RESIN', lot: 'RS-2611-A', quantity: 1, expiresInDays: 18 },
  { resource: 'GRIT', lot: 'GR-2611-A', quantity: 10 },
  { resource: 'POUCH', lot: 'PO-2611-A', quantity: 150, expiresInDays: 300 },
  { resource: 'POUCH', lot: 'PO-2609-X', quantity: 20, expiresInDays: -5 },
  { resource: 'TRAY', lot: 'TR-2611-A', quantity: 10 },
  { resource: 'FIXTURE', lot: 'LOT-FIXTURE-2610-01', quantity: 10 },
  { resource: 'COVER', lot: 'LOT-COVER-2610-01', quantity: 2 },
];

const RECEIPTS: readonly SeedReceipt[] = [
  {
    supplier: 'Siam Titanium Supply', supplierRef: 'INV-88213', note: 'Two 3 m bars', daysAgo: 4,
    lines: [{ resource: 'TIBAR', quantity: 2, unit: 'bar', lot: 'TIB-2611-B' }],
  },
  {
    supplier: 'MedPack Ltd', supplierRef: 'DN-5120', note: 'Blister packs', daysAgo: 7,
    lines: [{ resource: 'POUCH', quantity: 1, unit: 'box', lot: 'PO-2611-B', expiresInDays: 365 }],
  },
  {
    supplier: 'Dental Ceramics Supply', supplierRef: '', note: 'Zirconia discs on order: post when they arrive', daysAgo: null,
    lines: [{ resource: 'ZRDISC', quantity: 5, unit: 'disc', lot: 'ZR-2612-A', expiresInDays: 730 }],
  },
];

export const REMAKE_REASON = 'Marginal gap over 50 µm on the optical scan';

/**
 * 18 orders in creation order (ORD-0001 … ORD-0018). Three are customer orders (ADR-49):
 * CO-0001 (crown + abutment) is finished and shipped, CO-0002 (guide + abutment) is finished and
 * ready to ship, CO-0003 (2 abutments finished, 2 crowns still milling) is part done.
 */
const ORDERS: readonly SeedOrder<S>[] = [
  { product: 'FIXTURE', customer: 'KKDL', caseRef: 'STOCK-2611-01', quantity: 20, priority: 'NORMAL', dueInDays: -5, createdAtHour: 2, end: { kind: 'COMPLETED' } },
  { product: 'CROWN', customer: 'BDC', customerOrder: 'shipped', caseRef: 'PT-2611-02', quantity: 1, priority: 'NORMAL', dueInDays: -3, createdAtHour: 12, end: { kind: 'COMPLETED' } },
  { product: 'ABUT', customer: 'BDC', customerOrder: 'shipped', caseRef: 'PT-2611-02', quantity: 1, priority: 'NORMAL', dueInDays: -3, createdAtHour: 12, end: { kind: 'COMPLETED' } },
  { product: 'ABUT', customer: 'SSD', caseRef: 'PT-2611-04', quantity: 1, priority: 'NORMAL', dueInDays: -2, createdAtHour: 30, end: { kind: 'COMPLETED' } },
  {
    product: 'GUIDE', customer: 'PKI', caseRef: 'PT-2611-05', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 44,
    end: { kind: 'CANCELLED', step: 'PRINT', reason: 'Patient chose a removable denture instead' },
  },
  {
    product: 'CROWN', customer: 'SSD', caseRef: 'PT-2611-06', quantity: 2, priority: 'URGENT', dueInDays: 1, createdAtHour: 56,
    end: { kind: 'AT', step: 'QC', stage: 'WAITING' }, rework: { to: 'MILL', reason: REMAKE_REASON },
  },
  { product: 'BRIDGE', customer: 'CMDH', caseRef: 'PT-2611-07', quantity: 1, priority: 'NORMAL', dueInDays: -1, createdAtHour: 80, end: { kind: 'AT', step: 'PACK', stage: 'WAITING' } },
  { product: 'GUIDE', customer: 'CMDH', customerOrder: 'ready', caseRef: 'PT-2611-08', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 110, end: { kind: 'COMPLETED' } },
  { product: 'ABUT', customer: 'CMDH', customerOrder: 'ready', caseRef: 'PT-2611-08', quantity: 1, priority: 'NORMAL', dueInDays: 2, createdAtHour: 110, end: { kind: 'COMPLETED' } },
  { product: 'CROWN', customer: 'BDC', caseRef: 'PT-2611-10', quantity: 1, priority: 'NORMAL', dueInDays: 0, createdAtHour: 200, end: { kind: 'AT', step: 'QC', stage: 'IN_PROGRESS' } },
  { product: 'FIXTURE', customer: 'KKDL', caseRef: 'STOCK-2611-11', quantity: 30, priority: 'NORMAL', dueInDays: 2, createdAtHour: 230, end: { kind: 'AT', step: 'SURF', stage: 'IN_PROGRESS' } },
  { product: 'ABUT', customer: 'PKI', customerOrder: 'part', caseRef: 'PT-2611-12', quantity: 2, priority: 'NORMAL', dueInDays: 4, createdAtHour: 236, end: { kind: 'COMPLETED' } },
  { product: 'CROWN', customer: 'PKI', customerOrder: 'part', caseRef: 'PT-2611-12', quantity: 2, priority: 'NORMAL', dueInDays: 4, createdAtHour: 236, end: { kind: 'AT', step: 'MILL', stage: 'IN_PROGRESS' } },
  // 2 kits need 8 of each part: the 10 fixtures in stock cover theirs, the 2 cover screws do not,
  // so the order makes sub-orders for 6 cover screws (SUB-0001) and 8 healing abutments (SUB-0002).
  { product: 'KIT', customer: 'KKDL', caseRef: 'STOCK-2611-14', quantity: 2, priority: 'NORMAL', dueInDays: 12, createdAtHour: 250, end: { kind: 'AT', step: 'CLEAN', stage: 'WAITING' } },
  { product: 'FIXTURE', customer: 'SSD', caseRef: 'STOCK-2611-15', quantity: 10, priority: 'NORMAL', dueInDays: 9, createdAtHour: 262, end: { kind: 'AT', step: 'SWISS', stage: 'WAITING' } },
  { product: 'GUIDE', customer: 'SSD', caseRef: 'PT-2611-16', quantity: 2, priority: 'NORMAL', dueInDays: 2, createdAtHour: 264, end: { kind: 'AT', step: 'PRINT', stage: 'IN_PROGRESS' } },
  // Short of zirconia: what is left does not cover 2 bridges until the draft receipt is posted.
  { product: 'BRIDGE', customer: 'CMDH', caseRef: 'PT-2611-17', quantity: 2, priority: 'URGENT', dueInDays: 5, createdAtHour: 270, end: { kind: 'AT', step: 'CAD', stage: 'WAITING' } },
  { product: 'ABUT', customer: 'BDC', caseRef: 'PT-2611-18', quantity: 1, priority: 'NORMAL', dueInDays: 6, createdAtHour: 276, end: { kind: 'AT', step: 'CAD', stage: 'IN_PROGRESS' } },
];

function actualPerUnit(orderIndex: number, step: string, resource: string, planned: number): number {
  if (step === 'MILL' && resource === 'MILL' && orderIndex % 3 === 0) return planned + 0.25;
  if (step === 'SWISS' && resource === 'LATHE' && orderIndex % 2 === 0) return planned + 0.02;
  if (step === 'SINTER' && resource === 'SINTERF' && orderIndex % 2 === 1) return planned + 0.5;
  return planned;
}

export const DENTAL: SeedDataset = {
  uoms: UOMS, conversions: CONVERSIONS, resources: RESOURCES, stations: STATIONS, products: PRODUCTS,
  roles: ROLES, labour: LABOUR, machines: MACHINES, customers: CUSTOMERS, demoCustomer: 'BDC',
  openingLots: OPENING_LOTS, receipts: RECEIPTS, orders: ORDERS,
  shipments: [{ customerOrder: 'shipped', reference: 'Kerry Express KEX-2611-0418', afterHours: 4 }],
  actors: ACTORS, actualPerUnit,
};

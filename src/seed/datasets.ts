/**
 * The registry of demo data sets (ADR-51). Each one is a complete, self-contained set of
 * definitions, opening stock, receipts and order history that `seedDemo` replays through the
 * module commands; `classic` (the original data in ./data.ts) is the default.
 */
import {
  ACTORS, CONVERSIONS, CUSTOMERS, LABOUR, MACHINES, OPENING_LOTS, ORDERS, PRODUCTS, RECEIPTS, RESOURCES, ROLES, STATIONS, UOMS,
  actualPerUnit,
  type SeedConversion, type SeedCustomer, type SeedLot, type SeedMachine, type SeedOrder, type SeedProduct, type SeedReceipt,
  type SeedResource, type SeedRole, type SeedStation, type SeedUom,
} from './data';
import { DENTAL } from './dental';
import { GUIDES } from './guides';
import { JOINTS } from './joints';
import { DATASET_OPTIONS, type DatasetKey } from './dataset-options';

/** Ship a customer order (ADR-50) this many hours after its last item finished. */
export type SeedShipment = { customerOrder: string; reference: string; afterHours: number };

export type SeedDataset = {
  uoms: readonly SeedUom[];
  conversions: readonly SeedConversion[];
  resources: readonly SeedResource[];
  /** In board order. */
  stations: readonly SeedStation<string>[];
  products: readonly SeedProduct<string>[];
  roles: readonly SeedRole<string>[];
  labour: readonly { name: string; role: string }[];
  machines: readonly SeedMachine<string>[];
  customers: readonly SeedCustomer[];
  /** The customer the demo customer account (`customer`, ADR-38) belongs to. */
  demoCustomer: string;
  openingLots: readonly SeedLot[];
  receipts: readonly SeedReceipt[];
  /** In creation order: ORD-0001, ORD-0002, … */
  orders: readonly SeedOrder<string>[];
  shipments: readonly SeedShipment[];
  /** Staff names that take turns doing the seeded work. */
  actors: readonly string[];
  /** Actual quantity used per unit, deterministic, so planned-vs-actual variance shows on a few steps. */
  actualPerUnit(orderIndex: number, step: string, resource: string, planned: number): number;
};

export const CLASSIC: SeedDataset = {
  uoms: UOMS, conversions: CONVERSIONS, resources: RESOURCES, stations: STATIONS, products: PRODUCTS,
  roles: ROLES, labour: LABOUR, machines: MACHINES, customers: CUSTOMERS, demoCustomer: 'LSMC',
  openingLots: OPENING_LOTS, receipts: RECEIPTS, orders: ORDERS, shipments: [], actors: ACTORS, actualPerUnit,
};

const DATA: Record<DatasetKey, SeedDataset> = { classic: CLASSIC, dental: DENTAL, joints: JOINTS, guides: GUIDES };

/** Every data set: its name and description (as the reset dialog shows them) and its data. */
export const DATASETS = Object.fromEntries(
  DATASET_OPTIONS.map((o) => [o.key, { label: o.label, description: o.description, data: DATA[o.key] }]),
) as Record<DatasetKey, { label: string; description: string; data: SeedDataset }>;

/**
 * The demo data sets Reset demo data can load (ADR-51): keys, names and one-line descriptions
 * only, so the reset dialog (a client component) can list them without loading the data itself.
 */
export const DATASET_OPTIONS = [
  {
    key: 'classic',
    label: 'Orthopaedic & cranio-maxillofacial (current)',
    description: 'Titanium cranial, mandible, spinal and pelvic implants, a polymer knee guide and spinal fixation kits: 15 orders.',
  },
  {
    key: 'dental',
    label: 'Dental implants & restorations',
    description: 'Implant fixtures, custom abutments, zirconia crowns and bridges, surgical guides and implant kits: 18 orders, 3 customer orders.',
  },
] as const;

export type DatasetKey = (typeof DATASET_OPTIONS)[number]['key'];

/** The data set used when none is chosen: the original demo data. */
export const DEFAULT_DATASET: DatasetKey = 'classic';

export function isDatasetKey(v: unknown): v is DatasetKey {
  return typeof v === 'string' && DATASET_OPTIONS.some((o) => o.key === v);
}

/**
 * The demo data sets Change demo data can load (ADR-51): keys, names and one-line descriptions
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
  {
    key: 'joints',
    label: 'Hip & knee joint replacements',
    description: 'Hip stems, acetabular cups and knee components machined, porous-coated and polished; total knee kits: 13 orders, 3 customer orders.',
  },
  {
    key: 'guides',
    label: '3D-printed surgical guides & models',
    description: 'Patient-specific knee, spine and jaw guides printed in nylon, and colour anatomical models: 12 orders, one printer per material.',
  },
] as const;

export type DatasetKey = (typeof DATASET_OPTIONS)[number]['key'];

/** The data set used when none is chosen: the original demo data. */
export const DEFAULT_DATASET: DatasetKey = 'classic';

export function isDatasetKey(v: unknown): v is DatasetKey {
  return typeof v === 'string' && DATASET_OPTIONS.some((o) => o.key === v);
}

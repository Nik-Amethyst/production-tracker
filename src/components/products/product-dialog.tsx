'use client';

import { useRouter } from 'next/navigation';
import { saveProductAction } from '@/app/(app)/setup/products/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';

const fields = (p?: { code: string; name: string; description: string }): FormField[] => [
  { name: 'code', label: 'Code', type: 'text', value: p?.code, readOnly: !!p, maxLength: 20, hint: p ? '(fixed)' : '(A–Z, 0–9, -)', placeholder: 'e.g. RIB-PLATE' },
  { name: 'name', label: 'Name', type: 'text', value: p?.name, maxLength: 80 },
  { name: 'description', label: 'Description', type: 'textarea', value: p?.description, hint: '(optional)', maxLength: 500 },
];

/** New product: after creating, go straight to the editor to build its SOP. */
export function NewProductDialog() {
  const router = useRouter();
  return (
    <EntityDialog primary triggerLabel="New product" title="New product" submitLabel="Create"
      description="Next you will add its operations and materials."
      fields={fields()} action={saveProductAction}
      onSuccess={(res) => { if (res.code) router.push(`/setup/products/${encodeURIComponent(res.code)}/edit`); }} />
  );
}

export function EditProductDialog({ product }: { product: { id: number; code: string; name: string; description: string; version: number } }) {
  return (
    <EntityDialog triggerLabel="Edit details" triggerAriaLabel={`Edit details of ${product.name}`} title={`Edit details of ${product.name}`}
      fields={fields(product)} action={saveProductAction} extra={{ id: product.id, version: product.version }} successMessage={`${product.name} saved`} />
  );
}

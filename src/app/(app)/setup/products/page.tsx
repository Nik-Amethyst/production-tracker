import Link from 'next/link';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listProducts } from '@/modules/catalog';
import { deleteProductAction, setProductActiveAction } from '@/app/(app)/setup/products/actions';
import { EditProductDialog, NewProductDialog } from '@/components/products/product-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Products' };

export default function ProductsPage() {
  const products = listProducts(getDb(), { includeArchived: true });
  const rows: SetupRow[] = products.map((p) => ({
    id: p.id,
    search: `${p.name} ${p.code}`.toLowerCase(),
    archived: !p.active,
    cells: [
      <span key="n">
        <Link href={`/setup/products/${encodeURIComponent(p.code)}`} className="font-medium hover:underline">{p.name}</Link>
        <span className="block font-mono text-[0.8125rem] text-muted-foreground">{p.code}</span>
      </span>,
      p.operationCount,
      p.bomCount,
      p.revision === 0 ? <span key="r" className="text-muted-foreground">None yet</span> : `Rev ${p.revision}`,
      p.orderable
        ? <Badge key="o" variant="secondary">Orderable</Badge>
        : <span key="o" className="whitespace-normal">
          <Badge variant="outline" className="text-muted-foreground">Not orderable</Badge>
          <span className="block text-[0.8125rem] text-muted-foreground">{p.reason}</span>
        </span>,
    ],
    actions: (
      <>
        <EditProductDialog product={p} />
        <ArchiveButton name={p.name} active={p.active} action={setProductActiveAction.bind(null, p.id)} />
        <DeleteButton name={p.name} noun="product" action={deleteProductAction.bind(null, p.id)} />
      </>
    ),
  }));
  return (
    <>
      <PageHeader title="Products" description="What the line makes: each product's operations, resources and materials." />
      <SetupTable label="Products" minWidth="min-w-[52rem]"
        columns={[{ header: 'Product' }, { header: 'Operations', align: 'right' }, { header: 'BOM lines', align: 'right' }, { header: 'Revision' }, { header: 'Status' }]}
        rows={rows} empty="No products yet." action={<NewProductDialog />} />
    </>
  );
}

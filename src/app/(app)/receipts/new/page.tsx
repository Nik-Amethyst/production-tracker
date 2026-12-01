import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { NewReceiptForm } from '@/components/receipts/new-receipt-form';
import { getDb } from '@/shared/db/client';
import { listResources } from '@/modules/inventory';
import { can, refusal } from '@/modules/identity';
import { requireStaff } from '@/lib/session';

export const metadata = { title: 'New receipt' };

type Params = Record<string, string | string[] | undefined>;

/** Nothing is created by visiting this page: the form's submit makes the draft. */
export default async function NewReceiptPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireStaff();
  if (!can(user.role, 'receipts.manage')) {
    return <PageHeader title="New receipt" description={refusal(user.role, 'receipts.manage')} />;
  }
  const sp = await searchParams;
  const material = Array.isArray(sp.material) ? sp.material[0] : sp.material;
  const materials = listResources(getDb()).filter((m) => m.kind === 'MATERIAL' || m.kind === 'PRODUCT');
  const preselected = materials.find((m) => m.code === material)?.id;
  return (
    <>
      <Link href="/receipts" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />Receipts
      </Link>
      <PageHeader title="New receipt" description="Start a draft, then set the quantity, unit and lot before posting it." />
      <NewReceiptForm materials={materials.map((m) => ({ id: m.id, label: m.name }))} preselected={preselected} />
    </>
  );
}

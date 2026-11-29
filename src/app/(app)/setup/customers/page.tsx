import Link from 'next/link';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listCustomers, type CustomerView } from '@/modules/customers';
import { listOrders } from '@/modules/production';
import { deleteCustomerAction, saveCustomerAction, setCustomerActiveAction } from '@/app/(app)/setup/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';

export const metadata = { title: 'Customers' };

/** Customer dialog (ADR-36): who orders are made for. */
const fields = (c?: CustomerView): FormField[] => [
  { name: 'code', label: 'Code', type: 'text', value: c?.code, readOnly: !!c, maxLength: 20, hint: c ? '(fixed)' : '(A–Z, 0–9, -)', placeholder: 'e.g. NGH' },
  { name: 'name', label: 'Name', type: 'text', value: c?.name, maxLength: 80, placeholder: 'e.g. Northgate General Hospital' },
  { name: 'contactName', label: 'Contact', type: 'text', value: c?.contactName, maxLength: 80, hint: '(optional)' },
  { name: 'phone', label: 'Phone', type: 'text', value: c?.phone, maxLength: 40, hint: '(optional)' },
  { name: 'email', label: 'Email', type: 'text', value: c?.email, maxLength: 120, hint: '(optional)' },
  { name: 'address', label: 'Address', type: 'textarea', value: c?.address, maxLength: 300, hint: '(optional)' },
];

const link = 'rounded-sm underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30';

export default function CustomersPage() {
  const db = getDb();
  const all = listCustomers(db, { includeArchived: true });
  const orders = listOrders(db, {}, new Date());
  const rows: SetupRow[] = all.map((c) => {
    const mine = orders.filter((o) => o.customer?.id === c.id);
    const active = mine.filter((o) => o.status === 'ACTIVE').length;
    return {
      id: c.id,
      search: `${c.name} ${c.code} ${c.contactName} ${c.email}`.toLowerCase(),
      archived: !c.active,
      cells: [
        <span key="n">{c.name}<span className="block font-mono text-[0.8125rem] text-muted-foreground">{c.code}</span></span>,
        <span key="c" className="block whitespace-normal">
          {c.contactName || <span className="text-muted-foreground">–</span>}
          {(c.phone || c.email) && <span className="block text-[0.8125rem] text-muted-foreground">{[c.phone, c.email].filter(Boolean).join(' · ')}</span>}
        </span>,
        mine.length === 0 ? <span key="o" className="text-muted-foreground">None</span> : (
          <Link key="o" href={`/orders?q=${encodeURIComponent(c.name)}`} className={link}>
            {mine.length} {mine.length === 1 ? 'order' : 'orders'}{active > 0 ? `, ${active} active` : ''}
          </Link>
        ),
        c.active ? 'Active' : <Badge key="s" variant="outline" className="text-muted-foreground">Archived</Badge>,
      ],
      actions: (
        <>
          <EntityDialog triggerLabel="Edit" triggerAriaLabel={`Edit ${c.name}`} title={`Edit ${c.name}`}
            fields={fields(c)} action={saveCustomerAction} extra={{ id: c.id, version: c.version }} successMessage={`${c.name} saved`} />
          <ArchiveButton name={c.name} active={c.active} action={setCustomerActiveAction.bind(null, c.id)} />
          <DeleteButton name={c.name} noun="customer" action={deleteCustomerAction.bind(null, c.id)}
            description={`This permanently deletes ${c.name}. It only works if no order names them; otherwise archive them instead.`} />
        </>
      ),
    };
  });
  return (
    <>
      <PageHeader title="Customers" description="The hospitals and clinics orders are made for. Every new order names one; archived customers keep their orders but take no new ones." />
      <SetupTable label="Customers" minWidth="min-w-[52rem]"
        columns={[{ header: 'Customer' }, { header: 'Contact' }, { header: 'Orders' }, { header: 'Status' }]}
        rows={rows} empty="No customers yet."
        action={<EntityDialog primary triggerLabel="New customer" title="New customer" submitLabel="Create"
          fields={fields()} action={saveCustomerAction} />} />
    </>
  );
}

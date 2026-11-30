import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listCustomers } from '@/modules/customers';
import { formatDateTime } from '@/shared/format';
import {
  MIN_PASSWORD, ROLES, ROLE_LABEL, SECURITY_EVENT_LABEL, can, listSecurityEvents, listUsers, refusal, type UserView,
} from '@/modules/identity';
import { requireStaff } from '@/lib/session';
import { deleteUserAction, saveUserAction, setUserActiveAction } from '@/app/(app)/users/actions';
import { EntityDialog, type FormField } from '@/components/setup/entity-dialog';
import { ArchiveButton, DeleteButton } from '@/components/setup/row-actions';
import { SetupTable, type SetupRow } from '@/components/setup/setup-table';
import { cn } from '@/lib/utils';

const th = 'px-3 py-2 text-left font-normal';
const WARN = new Set(['SIGN_IN_FAILED', 'SIGN_IN_THROTTLED', 'REFUSED']);

export const metadata = { title: 'Users' };

const ROLE_HELP: Record<(typeof ROLES)[number], string> = {
  ADMIN: 'Everything, including users and Reset demo',
  PLANNER: 'Orders, receipts, setup and products',
  OPERATOR: 'Start and complete steps that are not inspection',
  QA: 'Inspection steps, lot holds and releases',
};

const fields = (u?: UserView): FormField[] => [
  {
    name: 'username', label: 'Username', type: 'text', value: u?.username, readOnly: !!u, maxLength: 32,
    hint: u ? '(fixed)' : '(a–z, 0–9, . - _)', placeholder: 'e.g. jane.d',
  },
  { name: 'name', label: 'Name', type: 'text', value: u?.name, maxLength: 40, hint: '(recorded on their work)' },
  {
    name: 'role', label: 'Role', type: 'select', value: u?.role,
    options: ROLES.map((r) => ({ value: r, label: `${ROLE_LABEL[r]}: ${ROLE_HELP[r]}` })),
  },
  {
    name: 'password', label: u ? 'New password' : 'Password', type: 'password', maxLength: 200,
    hint: u ? '(leave blank to keep; changing it signs them out)' : `(at least ${MIN_PASSWORD} characters)`,
  },
];

export default async function UsersPage() {
  const me = await requireStaff();
  if (!can(me.role, 'users.manage')) {
    return <PageHeader title="Users" description={refusal(me.role, 'users.manage')} />;
  }
  const db = getDb();
  const users = listUsers(db);
  const customerName = new Map(listCustomers(db, { includeArchived: true }).map((c) => [c.id, c.name]));
  /** A customer account (ADR-38) shows whose it is. */
  const roleText = (u: UserView) => (u.role === 'CUSTOMER'
    ? `Customer · ${(u.customerId !== null && customerName.get(u.customerId)) || 'customer removed'}` : ROLE_LABEL[u.role]);
  const events = listSecurityEvents(db, 50);
  const rows: SetupRow[] = users.map((u) => ({
    id: u.id,
    search: `${u.username} ${u.name} ${roleText(u)}`.toLowerCase(),
    archived: !u.active,
    cells: [
      <span key="n">
        {u.name}
        {u.id === me.id && <Badge variant="outline" className="ml-2">You</Badge>}
        <span className="block font-mono text-[0.8125rem] text-muted-foreground">{u.username}</span>
      </span>,
      roleText(u),
      u.lastSignInAt ? formatDateTime(u.lastSignInAt) : <span key="l" className="text-muted-foreground">Never</span>,
      u.active ? 'Active' : <Badge key="s" variant="outline" className="text-muted-foreground">Deactivated</Badge>,
    ],
    actions: (
      <>
        {/* A customer account is the customer's own: staff can deactivate it, not edit it. */}
        {u.role !== 'CUSTOMER' && (
          <EntityDialog permission="users.manage" triggerLabel="Edit" triggerAriaLabel={`Edit ${u.username}`}
            title={`Edit ${u.username}`} fields={fields(u)} action={saveUserAction} extra={{ id: u.id, version: u.version }}
            successMessage={`${u.username} saved`} />
        )}
        {u.id !== me.id && (
          <ArchiveButton permission="users.manage" name={u.username} active={u.active}
            verbs={['Deactivate', 'Reactivate']} action={setUserActiveAction.bind(null, u.id)} />
        )}
        {!u.lastSignInAt && (
          <DeleteButton permission="users.manage" name={u.username} noun="user" action={deleteUserAction.bind(null, u.id)}
            description="This permanently deletes the user. Only users who have never signed in can be deleted; deactivate anyone else." />
        )}
      </>
    ),
  }));

  return (
    <>
      <PageHeader title="Users"
        description="Who can sign in, and what their role lets them change. Everyone signed in can view every page." />
      <SetupTable label="Users" minWidth="min-w-[48rem]" archivedLabel="Show deactivated"
        columns={[{ header: 'User' }, { header: 'Role' }, { header: 'Last signed in' }, { header: 'Status' }]}
        rows={rows}
        action={<EntityDialog permission="users.manage" primary triggerLabel="New user" title="New user"
          submitLabel="Create" fields={fields()} action={saveUserAction} />} />

      <section aria-labelledby="security-log-h" className="mt-10 grid gap-3">
        <div>
          <h2 id="security-log-h" className="text-base font-semibold">Security log</h2>
          <p className="text-sm text-muted-foreground">
            The latest 50 sign-ins, failed sign-ins, refused actions and user changes, newest first.
          </p>
        </div>
        <div tabIndex={0} role="region" aria-label="Security log, scrollable"
          className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <table aria-label="Security log" className="w-full min-w-[44rem] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>When</th>
                <th scope="col" className={th}>Event</th>
                <th scope="col" className={th}>By</th>
                <th scope="col" className={th}>User</th>
                <th scope="col" className={th}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Nothing logged yet.</td></tr>
              )}
              {events.map((e) => (
                <tr key={e.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-muted-foreground">
                    <time dateTime={e.at}>{formatDateTime(e.at)}</time>
                  </td>
                  <td className={cn('px-3 py-2 whitespace-nowrap', WARN.has(e.type) && 'font-medium text-risk')}>
                    {SECURITY_EVENT_LABEL[e.type]}
                  </td>
                  <td className="px-3 py-2 font-mono text-[0.8125rem]">{e.actor ?? '–'}</td>
                  <td className="px-3 py-2 font-mono text-[0.8125rem]">{e.target ?? '–'}</td>
                  <td className="px-3 py-2">{e.detail || <span className="text-muted-foreground">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

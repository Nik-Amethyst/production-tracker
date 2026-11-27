import { LogOut, UserRound } from 'lucide-react';
import { signOutAction } from '@/app/login/actions';
import { MIN_PASSWORD, ROLE_LABEL, type SessionUser } from '@/modules/identity';
import { ChangePasswordDialog } from './change-password-dialog';
import { cn } from '@/lib/utils';

/** Who is signed in, in the nav rail, with a sign-out button. Server component: a plain form post. */
export function UserMenu({ user, className }: { user: SessionUser; className?: string }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <UserRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col leading-tight" data-testid="signed-in-user">
        <span className="truncate font-medium">{user.name}</span>
        <span className="truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]} · {user.username}</span>
      </span>
      <ChangePasswordDialog minLength={MIN_PASSWORD} />
      <form action={signOutAction}>
        <button type="submit" title="Sign out" aria-label="Sign out"
          className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">
          <LogOut aria-hidden className="size-4" />
        </button>
      </form>
    </div>
  );
}

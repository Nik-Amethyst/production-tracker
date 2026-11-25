import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="max-w-[60ch] py-10">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Page not found</h1>
      <p className="mt-2 text-muted-foreground">
        There is nothing at this address. If you followed a link to an order, it may have been
        removed by a demo reset.
      </p>
      <Link href="/" className={buttonVariants({ variant: 'outline', className: 'mt-5' })}>
        Back to dashboard
      </Link>
    </div>
  );
}

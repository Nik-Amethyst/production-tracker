import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export const metadata = { title: 'Order not found' };

export default function OrderNotFound() {
  return (
    <div className="max-w-[60ch] py-10">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Order not found</h1>
      <p className="mt-2 text-muted-foreground">
        No order has this code. It may have been removed by a demo reset, or the code may be mistyped.
      </p>
      <Link href="/orders" className={buttonVariants({ variant: 'outline', className: 'mt-5' })}>
        Back to orders
      </Link>
    </div>
  );
}

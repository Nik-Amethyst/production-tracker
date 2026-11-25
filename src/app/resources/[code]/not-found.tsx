import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export const metadata = { title: 'Resource not found' };

export default function ResourceNotFound() {
  return (
    <div className="max-w-[60ch] py-10">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Resource not found</h1>
      <p className="mt-2 text-muted-foreground">
        No resource has this code. It may have been removed by a demo reset, or the code may be mistyped.
      </p>
      <Link href="/resources" className={buttonVariants({ variant: 'outline', className: 'mt-5' })}>
        Back to resources
      </Link>
    </div>
  );
}

import { PackageX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/** "Material out of stock": the order still needs more material than is available now (ADR-25). */
export function MaterialShortBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn('border-risk/50 font-medium text-risk', className)}>
      <PackageX aria-hidden />
      Material out of stock
    </Badge>
  );
}

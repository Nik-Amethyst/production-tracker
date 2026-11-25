import { PageHeader } from '@/components/page-header';

export const metadata = { title: 'Production board' };

export default function BoardPage() {
  return <PageHeader title="Production board" description="Every active order at its current step." />;
}

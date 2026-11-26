import { ResourceSetupPage } from '@/components/setup/resource-setup';

export const metadata = { title: 'Machines' };

export default function Page() {
  return <ResourceSetupPage kind="MACHINE" />;
}

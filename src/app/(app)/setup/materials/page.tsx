import { ResourceSetupPage } from '@/components/setup/resource-setup';

export const metadata = { title: 'Materials' };

export default function Page() {
  return <ResourceSetupPage kind="MATERIAL" />;
}

import { redirect } from 'next/navigation';

/** The workflow view moved into Setup → Stations. */
export default function WorkflowPage(): never {
  redirect('/setup/stations');
}

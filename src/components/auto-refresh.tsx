'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Keeps every screen current with other operators' changes: re-fetch server data every 10 s
 *  while the tab is visible. Client state (open dialogs, typed values) survives a refresh. */
export function AutoRefresh({ intervalMs = 10_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [router, intervalMs]);
  return null;
}

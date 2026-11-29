'use client';

import SEED_CREDENTIALS from '@roviq/database/seed-credentials';
import { DevCard } from './dev-card';

/** A seeded account to type in. Load it only outside production: it holds passwords. */
export function DevCredentials({ account, role }: { account: 'ADMIN' | 'RESELLER'; role: string }) {
  const { username, password } = SEED_CREDENTIALS[account];
  return (
    <DevCard>
      <div className="space-y-1 font-mono text-xs text-muted-foreground">
        <div>
          <span className="font-medium text-foreground">{username}</span> / {password}
          <span className="ms-2 text-[10px]">({role})</span>
        </div>
      </div>
    </DevCard>
  );
}

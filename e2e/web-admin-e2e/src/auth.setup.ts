import { test as setup } from '@playwright/test';
import { signInAndSave } from '../../shared/auth-state';

// Platform admin portal at admin.localhost:4200 uses the `adminLogin`
// mutation (platform scope) — no institute selection step.
setup('authenticate as platform admin', async ({ page }) => {
  await signInAndSave(page, 'admin');
});

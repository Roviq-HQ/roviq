import { test as setup } from '@playwright/test';
import { signInAndSave } from '../../shared/auth-state';

setup('authenticate as reseller', async ({ page }) => {
  await signInAndSave(page, 'reseller');
});

import { test as setup } from '@playwright/test';
import { signInAndSave } from '../../shared/auth-state';

setup('authenticate as institute admin', async ({ page }) => {
  await signInAndSave(page, 'institute');
});

setup('authenticate as teacher for account preferences', async ({ page }) => {
  await signInAndSave(page, 'institute-teacher');
});

/** A guardian raises a concern on the Privacy page; the institute admin starts and answers it. */

import { randomUUID } from 'node:crypto';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { answerConcernsViaApi } from '../../shared/api-client';
import { expect, test } from '../../shared/console-guardian';
import { E2E_USERS } from '../../shared/seed-fixtures';

const ids = testIds.institutePrivacy;

test('a guardian raises a concern and reads the answer of the institute', async ({
  page,
  browser,
}) => {
  await page.goto('/en/settings/privacy');
  await expect(page.getByTestId(ids.concerns)).toBeVisible({ timeout: 15_000 });
  await answerConcernsViaApi(page);

  const text = `Please correct the blood group ${randomUUID()}`;
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guardian = await context.newPage();
  try {
    await guardian.goto('/en/login');
    await guardian.getByTestId('login-username-input').fill(E2E_USERS.GUARDIAN.username);
    await guardian.getByTestId('login-password-input').fill(E2E_USERS.GUARDIAN.password);
    await guardian.getByTestId('login-submit-btn').click();
    await expect(guardian).toHaveURL(/dashboard/, { timeout: 15_000 });
    await guardian.goto('/en/settings/privacy');
    await guardian.getByTestId(ids.raiseBtn).click();
    await guardian.getByTestId(ids.raiseCategory).click();
    await guardian.getByRole('option', { name: 'Correct my data' }).click();
    await guardian.getByTestId(ids.raiseDescription).fill(text);
    await guardian.getByTestId(ids.raiseSubmitBtn).click();
    const mine = guardian.getByRole('listitem').filter({ hasText: text });
    await expect(mine).toContainText('Open');
    await expect(guardian.getByTestId(ids.concerns)).toHaveCount(0);
    const number = (await mine.textContent())?.match(/GRV-\d+/)?.[0] ?? '';

    await page.goto('/en/settings/privacy');
    await page.getByRole('button', { name: number, exact: true }).click();
    const sheet = page.getByTestId(ids.concernSheet);
    await expect(sheet).toContainText(text);
    await page.getByTestId(ids.concernStartBtn).click();
    await expect(sheet).toContainText('In progress');
    await page.getByTestId(ids.concernResponse).fill('Corrected in the profile.');
    await page.getByTestId(ids.concernResolveBtn).click();
    await expect(page.getByTestId(ids.concernAnswer)).toContainText('Corrected in the profile.');

    await guardian.reload();
    await expect(mine).toContainText('Answered');
    await expect(mine).toContainText('Corrected in the profile.');
  } finally {
    await context.close();
  }
});

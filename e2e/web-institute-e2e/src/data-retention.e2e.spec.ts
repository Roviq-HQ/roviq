/** The institute admin sets a retention period on the Privacy page and switches it off again. */

import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';

const ids = testIds.institutePrivacy;

test('the admin sets a retention period and switches it off', async ({ page }) => {
  await page.goto('/en/settings/privacy');
  const enquiries = page.getByTestId(ids.retentionEnquiries);
  await expect(enquiries).toBeVisible({ timeout: 15_000 });

  const save = async (months: string) => {
    await page.getByTestId(ids.retentionEditBtn).click();
    await page.getByTestId(ids.retentionMonthsInput).fill(months);
    await page.getByTestId(ids.retentionSaveBtn).click();
  };

  // A failed earlier run may have left it on.
  if (!(await enquiries.textContent())?.includes('Kept')) {
    await save('');
    await expect(enquiries).toContainText('Kept');
  }

  await save('5');
  await expect(page.getByText(/whole number from 6 to 120/)).toBeVisible();
  // The longest period: nothing in the seed is that old.
  await page.getByTestId(ids.retentionMonthsInput).fill('120');
  await page.getByTestId(ids.retentionSaveBtn).click();
  await expect(page.getByTestId(ids.retentionReview)).toContainText('0 enquiries');
  await page.getByTestId(ids.retentionConfirmBtn).click();
  await expect(enquiries).toContainText('120 months');
  await page.reload();
  await expect(enquiries).toContainText('120 months');

  await save('');
  await expect(enquiries).toContainText('Kept');
  await expect(page.getByTestId(ids.retentionReview)).toHaveCount(0);
});

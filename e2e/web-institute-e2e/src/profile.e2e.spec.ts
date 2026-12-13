/**
 * My Profile page E2E tests (institute portal).
 *
 * Default auth uses the institute admin (admin/admin123). Tests verify:
 *   - Page renders with title, personal details, editable form, role section
 *   - Personal details show seeded admin user data (read-only)
 *   - A malformed mobile number is refused before any code is sent
 *   - Navigation from sidebar works
 */

import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';

test.describe('My Profile', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/en/profile');
    await expect(page.getByTestId('profile-title')).toBeVisible({
      timeout: 15_000,
    });
  });

  test('renders page title and description', async ({ page }) => {
    await expect(page.getByTestId('profile-title')).toHaveText(/my profile/i);
  });

  test('shows personal details card with seeded user data', async ({ page }) => {
    const personal = page.getByTestId('profile-personal-section');
    await expect(personal).toBeVisible();

    // E2E default auth = admin user with firstName: "Admin", lastName: "Roviq", gender: "MALE"
    await expect(personal.getByText('Admin', { exact: true })).toBeVisible();
    await expect(personal.getByText('Roviq', { exact: true })).toBeVisible();
    await expect(personal.getByText('MALE', { exact: true })).toBeVisible();
  });

  test('shows editable details card with the phone input', async ({ page }) => {
    const editable = page.getByTestId('profile-editable-section');
    await expect(editable).toBeVisible();
    await expect(page.getByTestId(testIds.profilePhone.input)).toBeVisible();
    await expect(page.getByTestId(testIds.profilePhone.saveBtn)).toBeEnabled();
  });

  test('opens the profile picture dialog, with saving disabled until a photo is uploaded', async ({
    page,
  }) => {
    await page.getByTestId(testIds.profilePhoto.changeBtn).click();

    await expect(page.getByTestId(testIds.profilePhoto.dialog)).toBeVisible();
    await expect(page.getByTestId(testIds.profilePhoto.saveBtn)).toBeDisabled();
    await page.getByTestId(testIds.profilePhoto.cancelBtn).click();
    await expect(page.getByTestId(testIds.profilePhoto.dialog)).toBeHidden();
  });

  test('refuses a malformed mobile number without sending a code', async ({ page }) => {
    const phoneInput = page.getByTestId(testIds.profilePhone.input);
    await phoneInput.fill('1234');
    await page.getByTestId(testIds.profilePhone.saveBtn).click();

    await expect(page.getByTestId(testIds.profilePhone.numberError)).toBeVisible();
    await expect(phoneInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId(testIds.profilePhone.codeInput)).toHaveCount(0);
  });

  test('navigates to profile page from sidebar', async ({ page }) => {
    await page.goto('/en/dashboard');
    await expect(page.getByTestId('dashboard-welcome-card')).toBeVisible({
      timeout: 15_000,
    });

    await page.locator('nav a[href*="/profile"]').first().click();
    await expect(page).toHaveURL(/\/profile/, { timeout: 10_000 });
    await expect(page.getByTestId('profile-title')).toBeVisible();
  });
});

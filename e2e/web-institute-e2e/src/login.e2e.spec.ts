import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';
import { LoginPage } from '../../shared/pages/LoginPage';
import { E2E_USERS, SEED } from '../../shared/seed-fixtures';

// Login tests intentionally trigger GQL errors (invalid credentials)
test.use({ failOnConsoleErrors: false });

test.describe('Login Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/en/login');
  });

  test('renders login form with all fields', async ({ page }) => {
    await expect(page.getByTestId('login-title')).toBeVisible();
    await expect(page.getByTestId('login-description')).toBeVisible();
    await expect(page.getByTestId('login-username-input')).toBeVisible();
    await expect(page.getByTestId('login-password-input')).toBeVisible();
    await expect(page.getByTestId('login-submit-btn')).toBeVisible();
  });

  test('shows validation errors for empty submission', async ({ page }) => {
    await page.getByTestId('login-submit-btn').click();
    await expect(page.getByTestId('login-username-error')).toBeVisible();
    await expect(page.getByTestId('login-password-error')).toBeVisible();
  });

  test('shows error for invalid credentials', async ({ page }) => {
    await page.getByTestId('login-username-input').fill('wronguser');
    await page.getByTestId('login-password-input').fill('wrongpassword');
    await page.getByTestId('login-submit-btn').click();
    await expect(page.getByTestId('login-error')).toBeVisible({ timeout: 10_000 });
  });

  test('single-institute user logs in and redirects to dashboard', async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.login(E2E_USERS.TEACHER.username, E2E_USERS.TEACHER.password);
    await loginPage.expectRedirectToDashboard();
  });

  test('multi-institute user logs in and chooses an institute in a dialog', async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
    await expect(loginPage.instituteChoiceDialog()).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId(testIds.instituteChoice.title)).toBeVisible();
    await expect(loginPage.instituteChoice(SEED.INSTITUTE_1.name)).toBeVisible();
    await expect(loginPage.instituteChoice(SEED.INSTITUTE_2.name)).toBeVisible();
  });

  test('multi-institute user selects institute and reaches dashboard', async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
    await loginPage.selectInstitute(SEED.INSTITUTE_1.name);
    await loginPage.expectRedirectToDashboard();
  });

  test('a reload before choosing shows the login form again with nothing stored', async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
    await expect(loginPage.instituteChoiceDialog()).toBeVisible({ timeout: 15_000 });

    await page.reload();

    await expect(page.getByTestId('login-username-input')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await expect(loginPage.instituteChoiceDialog()).toBeHidden();
    await expect(page.getByTestId(testIds.instituteChoice.expired)).toBeHidden();
    await expect(page.getByTestId('login-error')).toBeHidden();
    const storedAuth = await page.evaluate(() =>
      ['access-token', 'refresh-token', 'user', 'memberships'].flatMap((key) => {
        const name = `roviq-institute-${key}`;
        return [localStorage.getItem(name), sessionStorage.getItem(name)].filter(
          (value) => value !== null,
        );
      }),
    );
    expect(storedAuth).toEqual([]);

    await loginPage.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
    await loginPage.selectInstitute(SEED.INSTITUTE_1.name);
    await loginPage.expectRedirectToDashboard();
  });

  test('a page asked for before sign-in opens after the institute is chosen', async ({ page }) => {
    await page.goto('/en/settings/roles');
    await expect(page).toHaveURL(/\/login\?returnUrl=/, { timeout: 15_000 });

    const loginPage = new LoginPage(page);
    await loginPage.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
    await loginPage.selectInstitute(SEED.INSTITUTE_1.name);

    await expect(page).toHaveURL(/\/settings\/roles/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Role Bottom Nav' })).toBeVisible({
      timeout: 15_000,
    });
  });
});

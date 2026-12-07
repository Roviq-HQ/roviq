import { expect, type Page } from '@playwright/test';
import { testIds } from '@roviq/ui/testing/testid-registry';

/**
 * Page object for the unified `/en/login` form.
 *
 * Selectors use data-testid attributes from `apps/web` — keep in sync
 * with that form. Used by all 3 portal projects (web-admin-e2e,
 * web-institute-e2e, web-reseller-e2e) since they all hit the same login UI
 * at different subdomains.
 */
export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(path = '/en/login') {
    await this.page.goto(path);
  }

  async fill(username: string, password: string) {
    await this.page.getByTestId('login-username-input').fill(username);
    await this.page.getByTestId('login-password-input').fill(password);
  }

  async submit() {
    await this.page.getByTestId('login-submit-btn').click();
  }

  /** Convenience: fill + submit. Does NOT wait for redirect. */
  async login(username: string, password: string) {
    await this.fill(username, password);
    await this.submit();
  }

  /** The dialog a multi-institute person chooses an institute in, on the institute login page. */
  instituteChoiceDialog() {
    return this.page.getByTestId(testIds.instituteChoice.dialog);
  }

  /** One institute's row in the choice dialog, found by its display name. */
  instituteChoice(instituteName: string) {
    return this.instituteChoiceDialog().getByRole('button', { name: instituteName });
  }

  /**
   * A multi-institute person chooses an institute in a dialog on `/login` after signing in on
   * the institute portal. Admin and reseller sign-in never asks for one.
   */
  async selectInstitute(instituteName: string) {
    await expect(this.instituteChoiceDialog()).toBeVisible({ timeout: 15_000 });
    await this.instituteChoice(instituteName).click();
  }

  async expectRedirectToDashboard() {
    await expect(this.page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
  }

  async expectError(message: string | RegExp) {
    await expect(this.page.getByTestId('login-error')).toContainText(message);
  }
}

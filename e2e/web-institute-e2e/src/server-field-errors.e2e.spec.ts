import { randomUUID } from 'node:crypto';
import { expect, test } from '../../shared/console-guardian';

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('institute: a taken staff email shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const email = `e2e.staff.${randomUUID().slice(0, 8)}@example.test`;
  const submit = page.getByTestId('staff-new-submit-btn');
  const emailInput = page.getByTestId('staff-new-email-input');
  const taken = page.locator('[data-slot="field-error"]');
  const fill = async (value: string) => {
    await page.goto('/en/people/staff/new');
    await page.getByTestId('staff-new-first-name-en').fill('E2E Teacher');
    await page.getByTestId('staff-new-gender-select').click();
    await page.getByRole('option', { name: 'Male', exact: true }).click();
    await emailInput.fill(value);
    await page.getByTestId('staff-new-employment-type-select').click();
    await page.getByRole('option').first().click();
  };
  const created = /people\/staff\/[0-9a-f-]{36}/;

  await fill(email);
  await submit.click();
  await expect(page).toHaveURL(created);

  await fill(email);
  await submit.click();
  await expect(taken).toBeVisible();

  await emailInput.fill(`b.${email}`);
  await expect(taken).toHaveCount(0);
  await submit.click();
  await expect(page).toHaveURL(created);
});

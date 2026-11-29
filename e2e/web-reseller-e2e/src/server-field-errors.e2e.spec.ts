import { randomUUID } from 'node:crypto';
import { expect, test } from '../../shared/console-guardian';

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('reseller: a taken plan code shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const code = `E2E-${randomUUID().slice(0, 8).toUpperCase()}`;
  const dialog = page.getByTestId('billing-create-plan-dialog');
  const submit = dialog.getByTestId('billing-plan-submit-btn');
  const codeInput = dialog.getByTestId('billing-plan-code-input');
  const taken = dialog.locator('[data-slot="field-error"]');
  const fill = async (value: string) => {
    await page.goto('/en/billing/plans');
    await page.getByTestId('billing-create-plan-btn').click();
    await dialog.getByTestId('billing-plan-name-input-en').fill(`E2E plan ${value}`);
    await codeInput.fill(value);
    await dialog.getByTestId('billing-plan-amount-input').fill('999');
  };

  await fill(code);
  await submit.click();
  await expect(dialog).toBeHidden();

  await fill(code);
  await submit.click();
  await expect(taken).toBeVisible();

  await codeInput.fill(`${code}-B`);
  await expect(taken).toHaveCount(0);
  await submit.click();
  await expect(dialog).toBeHidden();
});

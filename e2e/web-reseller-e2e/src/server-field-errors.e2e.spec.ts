import { randomUUID } from 'node:crypto';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';

const { resellerBillingPlans: ids } = testIds;

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('reseller: a taken plan code shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const code = `E2E-${randomUUID().slice(0, 8).toUpperCase()}`;
  const dialog = page.getByTestId(ids.createDialog);
  const submit = dialog.getByTestId(ids.submitBtn);
  const codeInput = dialog.getByTestId(ids.codeInput);
  const taken = dialog.getByTestId(ids.codeError);
  const fill = async (value: string) => {
    await page.goto('/en/billing/plans');
    await page.getByTestId(ids.createBtn).click();
    await dialog.getByTestId(ids.nameInput('en')).fill(`E2E plan ${value}`);
    await codeInput.fill(value);
    await dialog.getByTestId(ids.amountInput).fill('999');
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

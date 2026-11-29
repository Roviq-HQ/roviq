import { randomUUID } from 'node:crypto';
import { expect, test } from '../../shared/console-guardian';

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('admin: a taken institute group code shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const code = `e2e-${randomUUID().slice(0, 8)}`;
  const submit = page.getByTestId('institute-group-create-submit-btn');
  const codeInput = page.getByTestId('institute-group-code-input');
  const taken = page.locator('[data-slot="field-error"]');
  const fill = async (value: string) => {
    await page.goto('/en/admin/institute-groups/new');
    await page.getByTestId('institute-group-name-input').fill(`E2E group ${value}`);
    await codeInput.fill(value);
  };

  await fill(code);
  await submit.click();
  await expect(page).not.toHaveURL(/institute-groups\/new/);

  await fill(code);
  await submit.click();
  await expect(taken).toBeVisible();
  await expect(page).toHaveURL(/institute-groups\/new/);

  await codeInput.fill(`${code}-b`);
  await expect(taken).toHaveCount(0);
  await submit.click();
  await expect(page).not.toHaveURL(/institute-groups\/new/);
});

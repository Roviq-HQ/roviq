import { randomUUID } from 'node:crypto';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';

const { adminInstituteGroups: ids } = testIds;

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('admin: a taken institute group code shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const code = `e2e-${randomUUID().slice(0, 8)}`;
  const submit = page.getByTestId(ids.createSubmitBtn);
  const codeInput = page.getByTestId(ids.createCodeInput);
  const taken = page.getByTestId(ids.createCodeError);
  const fill = async (value: string) => {
    await page.goto('/en/admin/institute-groups/new');
    await page.getByTestId(ids.createNameInput).fill(`E2E group ${value}`);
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

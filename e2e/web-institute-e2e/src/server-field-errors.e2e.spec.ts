import { randomUUID } from 'node:crypto';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from '../../shared/console-guardian';

const { instituteStaff: ids } = testIds;

// The first submit is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('institute: a taken staff email shows under the field, clears on edit, then saves', async ({
  page,
}) => {
  const email = `e2e.staff.${randomUUID().slice(0, 8)}@example.test`;
  const submit = page.getByTestId(ids.newSubmitBtn);
  const emailInput = page.getByTestId(ids.newEmailInput);
  const taken = page.getByTestId(ids.newEmailError);
  const fill = async (value: string) => {
    await page.goto('/en/people/staff/new');
    await page.getByTestId(ids.newFirstName('en')).fill('E2E Teacher');
    await page.getByTestId(ids.newGenderSelect).click();
    await page.getByRole('option', { name: 'Male', exact: true }).click();
    await emailInput.fill(value);
    await page.getByTestId(ids.newEmploymentTypeSelect).click();
    await page.getByRole('option').first().click();
    await page.getByTestId(ids.newRoleSelect).click();
    await page.getByRole('option', { name: 'Class teacher', exact: true }).click();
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

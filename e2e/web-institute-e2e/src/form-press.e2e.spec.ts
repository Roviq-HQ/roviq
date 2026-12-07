import { expect, test } from '../../shared/console-guardian';
import { SEED } from '../../shared/seed-fixtures';
import { StudentDetailPage } from './pages/StudentDetailPage';

test('institute: the first press of Save saves after the field error clears on blur', async ({
  page,
}) => {
  const detail = new StudentDetailPage(page);
  await detail.gotoById(SEED.STUDENT_PROFILE_1.id);
  await detail.openAcademicsTab();
  const input = detail.rollNumberInput();
  await expect(input).toBeVisible();

  await input.fill('not valid!');
  await input.blur();
  await expect(detail.rollNumberError()).toBeVisible();

  const rollNumber = `P${Date.now() % 1_000_000_000}`;
  await input.fill(rollNumber);
  // The press blurs the input; its validation removes the error line above the button.
  await detail.pressRollNumberSave();
  await expect(detail.rollNumberError()).toHaveCount(0);
  await expect(page.getByText(`Roll number ${rollNumber} saved`)).toBeVisible();
});

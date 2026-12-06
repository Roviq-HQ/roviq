/**
 * The admin sets up what an erasure erases; a guardian asks for a child and takes it back, and asks
 * again; the admin cannot approve a request of their own, approves the guardian's and reads the
 * result.
 */

import { testIds } from '@roviq/ui/testing/testid-registry';
import { instituteGraphql } from '../../shared/api-client';
import { expect, test } from '../../shared/console-guardian';
import { E2E_USERS, SEED_IDS } from '../../shared/seed-fixtures';

const ids = testIds.instituteDataErasure;
const setup = testIds.instituteErasureSetup;

test('an erasure from the setup to the result', async ({ page, browser }) => {
  // The default 30 s would end the test before its own wait of 60 s for the erasure.
  test.setTimeout(120_000);
  await page.goto('/en/settings/privacy');
  await expect(page.getByTestId(setup.status)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(setup.useRecommendedBtn).click();
  const before = await page.getByTestId(setup.status).textContent();
  await page.getByTestId(setup.saveBtn).click();
  await page.getByTestId(setup.confirmBtn).click();
  await expect(page.getByTestId(setup.status)).not.toHaveText(before ?? '');
  await page.reload();
  await expect(page.getByTestId(setup.status)).toContainText('Version');
  await expect(page.getByTestId(setup.unsavedNotice)).toHaveCount(0);

  const { academicYears } = await instituteGraphql<{
    academicYears: { id: string; isActive: boolean }[];
  }>(page, '{ academicYears { id isActive } }', {});
  const academicYearId = academicYears.find((year) => year.isActive)?.id;
  const { standards } = await instituteGraphql<{ standards: { id: string }[] }>(
    page,
    'query S($id: ID!) { standards(academicYearId: $id) { id } }',
    { id: academicYearId },
  );
  const { sections } = await instituteGraphql<{ sections: { id: string }[] }>(
    page,
    'query S($id: ID!) { sections(standardId: $id) { id } }',
    { id: standards[0]?.id },
  );
  const child = `Erasure ${Date.now()}`;
  const newStudent = async (firstName: string) => {
    const { createStudent } = await instituteGraphql<{
      createStudent: { id: string; admissionNumber: string };
    }>(
      page,
      'mutation C($input: CreateStudentInput!) { createStudent(input: $input) { id admissionNumber } }',
      {
        input: {
          firstName: { en: firstName },
          gender: 'FEMALE',
          standardId: standards[0]?.id,
          sectionId: sections[0]?.id,
          academicYearId,
        },
      },
    );
    return createStudent;
  };
  const student = await newStudent(child);
  const written = await newStudent('Written');
  const link = {
    studentProfileId: student.id,
    guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_1,
  };
  await instituteGraphql(
    page,
    'mutation L($input: LinkGuardianInput!) { linkGuardianToStudent(input: $input) { id } }',
    { input: { ...link, relationship: 'FATHER' } },
  );

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guardian = await context.newPage();
  try {
    await guardian.goto('/en/login');
    await guardian.getByTestId('login-username-input').fill(E2E_USERS.GUARDIAN.username);
    await guardian.getByTestId('login-password-input').fill(E2E_USERS.GUARDIAN.password);
    await guardian.getByTestId('login-submit-btn').click();
    await expect(guardian).toHaveURL(/dashboard/, { timeout: 15_000 });
    await guardian.goto('/en/settings/privacy');
    await expect(guardian.getByTestId(ids.mine)).toBeVisible({ timeout: 15_000 });
    await expect(guardian.getByTestId(ids.list)).toHaveCount(0);
    // A failed earlier run may have left one open.
    const open = guardian.getByRole('button', { name: /Take back the request/ });
    if (await open.count()) {
      await open.first().click();
      await guardian.getByTestId(ids.withdrawConfirmBtn).click();
      await expect(open).toHaveCount(0);
    }
    await guardian.getByTestId(ids.askBtn).click();
    await guardian.getByTestId(ids.childSelect).click();
    await guardian.getByRole('option').first().click();
    await expect(guardian.getByTestId(ids.previewRow('PHOTO'))).toBeVisible();
    await guardian.getByTestId(ids.sendBtn).click();
    await guardian.getByTestId(ids.confirmBtn).click();
    await expect(guardian.getByText('Waiting for a decision')).toBeVisible();
    await guardian.reload();
    await open.first().click();
    await guardian.getByTestId(ids.withdrawConfirmBtn).click();
    await expect(open).toHaveCount(0);
    // For the new child, left for the admin to approve.
    await guardian.getByTestId(ids.askBtn).click();
    await guardian.getByTestId(ids.childSelect).click();
    await guardian.getByRole('option', { name: child }).click();
    await guardian.getByTestId(ids.sendBtn).click();
    await guardian.getByTestId(ids.confirmBtn).click();
    await expect(open).toHaveCount(1);
  } finally {
    await context.close();
  }

  await page.reload();
  const row = (admissionNumber: string) =>
    page.getByRole('button', { name: new RegExp(admissionNumber) }).first();
  await page.getByTestId(ids.recordBtn).click();
  await page.getByTestId(ids.recordStudent).click();
  await page.getByTestId(ids.recordStudentSearch).fill(written.admissionNumber);
  await page.getByTestId(ids.recordStudentOption(written.id)).click();
  await page.getByTestId(ids.recordSaveBtn).click();
  await row(written.admissionNumber).click();
  await expect(page.getByTestId(ids.approveBlocked)).toContainText('somebody else');
  await expect(page.getByTestId(ids.approveBtn)).toBeDisabled();
  await page
    .getByTestId(ids.sheet)
    .getByRole('button', { name: /Take back the request/ })
    .click();
  await page.getByTestId(ids.withdrawConfirmBtn).click();
  await expect(page.getByTestId(ids.sheet)).toContainText('Taken back');
  await page.keyboard.press('Escape');

  await row(student.admissionNumber).click();
  await page.getByTestId(ids.approveBtn).click();
  await expect(
    page.getByTestId(ids.approveItems).getByTestId(ids.previewRow('PHOTO')),
  ).toBeVisible();
  await page.getByTestId(ids.approveInput).fill('wrong');
  await page.getByTestId(ids.approveConfirmBtn).click();
  await expect(page.getByTestId(ids.approveError)).toBeVisible();
  await page.getByTestId(ids.approveInput).fill(student.admissionNumber);
  await page.getByTestId(ids.approveConfirmBtn).click();
  await expect(page.getByTestId(ids.report)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId(ids.reportRow('ADDRESSES'))).toContainText('setup');

  await page.goto(`/en/people/students/${student.id}`);
  await page.getByTestId(ids.studentBannerLink).click();
  await expect(page.getByTestId(ids.report)).toBeVisible({ timeout: 15_000 });
  await instituteGraphql(
    page,
    'mutation R($input: RevokeGuardianAccessInput!) { revokeGuardianAccess(input: $input) { id } }',
    { input: link },
  );
});

test('a guardian reads the reason of a refusal on a phone', async ({ page, browser }) => {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 360, height: 740 },
  });
  const guardian = await context.newPage();
  const noSidewaysScroll = async () =>
    expect(
      await guardian.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
  try {
    await guardian.goto('/en/login');
    await guardian
      .getByTestId('login-username-input')
      .fill(E2E_USERS.MULTI_CHILD_GUARDIAN.username);
    await guardian
      .getByTestId('login-password-input')
      .fill(E2E_USERS.MULTI_CHILD_GUARDIAN.password);
    await guardian.getByTestId('login-submit-btn').click();
    await expect(guardian).toHaveURL(/dashboard/, { timeout: 15_000 });
    await guardian.goto('/en/settings/privacy');
    await expect(guardian.getByTestId(ids.askBtn)).toBeVisible({ timeout: 15_000 });
    const takeBack = guardian.getByRole('button', { name: /Take back the request/ });
    while (await takeBack.count()) {
      const left = (await takeBack.count()) - 1;
      await takeBack.first().click();
      await guardian.getByTestId(ids.withdrawConfirmBtn).click();
      await expect(takeBack).toHaveCount(left);
    }
    const ask = async () => {
      await guardian.getByTestId(ids.askBtn).click();
      await guardian.getByTestId(ids.childSelect).click();
      await guardian.getByRole('option').first().click();
      await expect(guardian.getByTestId(ids.preview)).toBeVisible();
      await noSidewaysScroll();
      await guardian.getByTestId(ids.sendBtn).click();
      await guardian.getByTestId(ids.confirmBtn).click();
    };
    // Read on the way through: the browser can drop a response body before the test asks for it.
    let requestId = '';
    await guardian.route('**/graphql', async (route) => {
      if (requestId || route.request().postDataJSON()?.operationName !== 'RequestDataErasure') {
        return route.continue();
      }
      const response = await route.fetch();
      requestId = (await response.json()).data.requestDataErasure.id;
      await route.fulfill({ response });
    });
    await ask();
    await expect(takeBack).toHaveCount(1);
    expect(requestId).not.toBe('');
    await ask();
    await expect(guardian.getByTestId(ids.form).getByRole('alert')).toContainText(
      'already has an erasure request',
    );

    await page.goto('/en/settings/privacy?erasure=PENDING');
    // Its own request: the other test of this file has open ones at the same moment.
    await page.getByTestId(ids.openBtn(requestId)).click();
    await page.getByTestId(ids.rejectBtn).click();
    await page.getByTestId(ids.rejectReason).fill('The register must be kept for now.');
    await page.getByTestId(ids.rejectConfirmBtn).click();
    await expect(page.getByTestId(ids.sheet)).toContainText('Rejected');

    await guardian.reload();
    await expect(guardian.getByTestId(ids.mine)).toContainText(
      'The register must be kept for now.',
    );
    await noSidewaysScroll();
  } finally {
    await context.close();
  }
});

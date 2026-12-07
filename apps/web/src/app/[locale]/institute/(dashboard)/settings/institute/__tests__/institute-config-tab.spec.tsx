/**
 * The configuration form is filled from the query; Apollo's objects carry `__typename`, which the
 * update input refuses, so saving any change failed.
 */
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import errors from '../../../../../../../../messages/en/error.json';
import messages from '../../../../../../../../messages/en/instituteSettings.json';

import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import type { MyInstituteData } from '../types';

const updateConfigMock = vi.fn();
vi.mock('../use-institute-settings', () => ({
  useUpdateInstituteConfig: () => [updateConfigMock, { loading: false }],
}));
vi.mock('../institute-languages', () => ({ InstituteLanguages: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { InstituteConfigTab } from '../institute-config-tab';

const INSTITUTE: MyInstituteData['myInstitute'] = {
  __typename: 'InstituteModel',
  group: null,
  rejection: null,
  id: 'inst-1',
  name: { en: 'Test Institute' },
  slug: 'test-institute',
  type: 'SCHOOL',
  status: 'ACTIVE',
  suspensionSource: null,
  setupStatus: 'COMPLETED',
  structureFramework: 'NEP',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  defaultLocale: 'en',
  supportedLocales: ['en', 'hi'],
  settings: {},
  contact: { emails: [], phones: [] },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1,
  address: null,
  affiliations: null,
  branding: null,
  code: null,
  departments: null,
  firstAdmin: null,
  groupId: null,
  groupName: null,
  identifiers: null,
  isDemo: null,
  resellerId: null,
  resellerName: null,
  config: {
    __typename: 'InstituteConfigModel',
    id: 'cfg-1',
    attendanceType: 'DAILY',
    openingTime: '07:30',
    closingTime: '14:00',
    shifts: [{ __typename: 'ShiftConfigModel', name: 'Morning', start: '07:30', end: '14:00' }],
    termStructure: [
      {
        __typename: 'TermConfigModel',
        label: 'Term 1',
        startDate: '2026-04-01',
        endDate: '2026-09-30',
      },
    ],
    sectionStrengthNorms: {
      __typename: 'SectionStrengthNormsModel',
      optimal: 40,
      hardMax: 45,
      exemptionAllowed: true,
    },
    admissionNumberConfig: null,
    tcClearanceDepartments: ['ACCOUNTS', 'LIBRARY'],
    gradingSystem: null,
    notificationPreferences: null,
    payrollConfig: null,
  },
};

/** The input is marked invalid and names, in `aria-describedby`, an element that shows the message. */
function expectFieldError(input: HTMLElement, message: string) {
  expect(input).toHaveAttribute('aria-invalid', 'true');
  const ids = input.getAttribute('aria-describedby')?.split(' ') ?? [];
  const described = ids.map((id) => document.getElementById(id)?.textContent ?? '');
  expect(described).toContain(message);
}

const config = messages.config;
const v = messages.validation;

async function pressSave() {
  const save = screen.getByRole('button', { name: messages.save });
  expect(save).toBeEnabled();
  await userEvent.click(save);
}

describe('InstituteConfigTab', () => {
  beforeEach(() => {
    updateConfigMock.mockReset();
    updateConfigMock.mockResolvedValue({ data: {} });
  });

  it('saves a changed norm without the query objects’ __typename', async () => {
    renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
    const optimal = await screen.findByRole('spinbutton', { name: /optimal strength/i });
    await userEvent.clear(optimal);
    await userEvent.type(optimal, '30');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateConfigMock).toHaveBeenCalledTimes(1));
    const { input } = updateConfigMock.mock.calls[0][0].variables;
    expect(JSON.stringify(input)).not.toContain('__typename');
    expect(input).toMatchObject({
      shifts: [{ name: 'Morning', start: '07:30', end: '14:00' }],
      termStructure: [{ label: 'Term 1', startDate: '2026-04-01', endDate: '2026-09-30' }],
      sectionStrengthNorms: { optimal: 30, hardMax: 45, exemptionAllowed: true },
    });
  });

  describe('departments that clear a transfer certificate', () => {
    const box = (department: string) =>
      screen.getByTestId(testIds.instituteSettings.tcClearanceDepartment(department));

    it('ticks the departments the institute has saved', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);

      await waitFor(() => expect(box('ACCOUNTS')).toBeChecked());
      expect(box('LIBRARY')).toBeChecked();
      expect(box('LAB')).not.toBeChecked();
      expect(box('TRANSPORT')).not.toBeChecked();
      expect(box('HOSTEL')).not.toBeChecked();
      expect(screen.getByText(config.tcClearanceDescription)).toBeInTheDocument();
    });

    it('saves the departments ticked', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      await waitFor(() => expect(box('ACCOUNTS')).toBeChecked());

      await userEvent.click(box('ACCOUNTS'));
      await userEvent.click(box('HOSTEL'));
      await pressSave();

      await waitFor(() => expect(updateConfigMock).toHaveBeenCalledTimes(1));
      expect(updateConfigMock.mock.calls[0][0].variables.input.tcClearanceDepartments).toEqual([
        'LIBRARY',
        'HOSTEL',
      ]);
    });

    it('saves an empty list when no department is ticked', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      await waitFor(() => expect(box('ACCOUNTS')).toBeChecked());

      await userEvent.click(box('ACCOUNTS'));
      await userEvent.click(box('LIBRARY'));
      await pressSave();

      await waitFor(() => expect(updateConfigMock).toHaveBeenCalledTimes(1));
      expect(updateConfigMock.mock.calls[0][0].variables.input.tcClearanceDepartments).toEqual([]);
    });
  });

  it('starts an institute with no section norms at the server’s default, exemptions on', async () => {
    const config = INSTITUTE.config;
    if (!config) throw new Error('fixture has a config');
    renderWithProviders(
      <InstituteConfigTab
        institute={{ ...INSTITUTE, config: { ...config, sectionStrengthNorms: null } }}
        loading={false}
      />,
    );
    expect(await screen.findByRole('switch', { name: /allow exemptions/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const optimal = screen.getByRole('spinbutton', { name: /optimal strength/i });
    await userEvent.clear(optimal);
    await userEvent.type(optimal, '30');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateConfigMock).toHaveBeenCalledTimes(1));
    expect(updateConfigMock.mock.calls[0][0].variables.input.sectionStrengthNorms).toEqual({
      optimal: 30,
      hardMax: 45,
      exemptionAllowed: true,
    });
  });

  it('shows a refused save inside the form, above the save button', async () => {
    updateConfigMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw', extensions: { code: 'VALIDATION_FAILED' } }],
      }),
    );
    vi.mocked(toast.error).mockClear();
    renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
    const optimal = await screen.findByRole('spinbutton', { name: /optimal strength/i });
    await userEvent.clear(optimal);
    await userEvent.type(optimal, '30');
    await userEvent.click(screen.getByRole('button', { name: messages.save }));

    const alert = await screen.findByTestId(testIds.form.submitError);
    expect(within(alert).getByText(messages.saveFailed)).toBeInTheDocument();
    expect(within(alert).getByText(errors.VALIDATION_FAILED)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  describe('a broken rule shows its message at its field, and nothing is sent', () => {
    it('shift name left empty', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      const name = await screen.findByLabelText(config.shiftName);
      await waitFor(() => expect(name).toHaveValue('Morning'));
      await userEvent.clear(name);
      await pressSave();

      await waitFor(() => expectFieldError(name, v.shiftNameRequired));
      expect(updateConfigMock).not.toHaveBeenCalled();
    });

    it('term name left empty', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      const label = await screen.findByLabelText(config.termLabel);
      await waitFor(() => expect(label).toHaveValue('Term 1'));
      await userEvent.clear(label);
      await pressSave();

      await waitFor(() => expectFieldError(label, v.termNameRequired));
      expect(updateConfigMock).not.toHaveBeenCalled();
    });

    it('hard maximum below the optimal strength', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      const hardMax = await screen.findByRole('spinbutton', { name: config.hardMax });
      await waitFor(() => expect(hardMax).toHaveValue(45));
      await userEvent.clear(hardMax);
      await userEvent.type(hardMax, '30');
      await pressSave();

      await waitFor(() => expectFieldError(hardMax, v.hardMaxBelowOptimal));
      expect(updateConfigMock).not.toHaveBeenCalled();
    });

    it('optimal strength of 0', async () => {
      renderWithProviders(<InstituteConfigTab institute={INSTITUTE} loading={false} />);
      const optimal = await screen.findByRole('spinbutton', { name: config.optimalStrength });
      await waitFor(() => expect(optimal).toHaveValue(40));
      await userEvent.clear(optimal);
      await userEvent.type(optimal, '0');
      await pressSave();

      await waitFor(() => expectFieldError(optimal, v.atLeastOne));
      expect(updateConfigMock).not.toHaveBeenCalled();
    });
  });
});

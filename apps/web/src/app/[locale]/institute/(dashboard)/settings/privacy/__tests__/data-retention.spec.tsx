import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataRetentionCard } from '../data-retention-card';
import {
  DATA_RETENTION,
  DATA_RETENTION_PREVIEW,
  UPDATE_DATA_RETENTION,
} from '../data-retention-queries';
import type { DataRetentionQuery } from '../data-retention-queries.generated';

const auth = vi.hoisted(() => ({ isImpersonated: false }));
vi.mock('@roviq/auth', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ids = testIds.institutePrivacy;
const OFF: DataRetentionQuery['dataRetention'] = {
  __typename: 'DataRetention',
  closedEnquiryMonths: null,
  nonAdmittedApplicationDays: null,
  erasedEnquiries: 0,
  erasedApplications: 0,
};
const YEAR = { closedEnquiryMonths: 12, nonAdmittedApplicationDays: null };
const NONE = { closedEnquiryMonths: null, nonAdmittedApplicationDays: null };
const read = (row: Partial<typeof OFF> = {}, maxUsageCount = 1) => ({
  request: { query: DATA_RETENTION },
  result: { data: { dataRetention: { ...OFF, ...row } } },
  maxUsageCount,
});
const preview = (input: object, due = { enquiries: 12, applications: 1 }) => ({
  request: { query: DATA_RETENTION_PREVIEW, variables: { input } },
  result: { data: { dataRetentionPreview: { __typename: 'DataRetentionPreview', ...due } } },
});
type Periods = Pick<typeof OFF, 'closedEnquiryMonths' | 'nonAdmittedApplicationDays'>;
const update = (input: Periods, current: Periods = NONE) => ({
  request: { query: UPDATE_DATA_RETENTION, variables: { input, current } },
  result: { data: { updateDataRetention: { ...OFF, ...input } } },
});
const refusal = (code: string) => ({
  errors: [new GraphQLError('refused', { extensions: { code } })],
});

const edit = async () => userEvent.click(await screen.findByTestId(ids.retentionEditBtn));
const typeMonths = (value: string) =>
  userEvent.type(screen.getByTestId(ids.retentionMonthsInput), value);
const submit = () => userEvent.click(screen.getByTestId(ids.retentionSaveBtn));

beforeEach(() => vi.clearAllMocks());

describe('data retention card', () => {
  it('says that everything is kept until a period is set', async () => {
    renderWithProviders(<DataRetentionCard />, { apolloMocks: [read()] });
    expect(await screen.findByTestId(ids.retentionEnquiries)).toHaveTextContent('Kept.');
    expect(screen.getByTestId(ids.retentionApplications)).toHaveTextContent('Kept.');
  });

  it('shows the periods and what was erased so far', async () => {
    renderWithProviders(<DataRetentionCard />, {
      apolloMocks: [
        read({
          closedEnquiryMonths: 24,
          nonAdmittedApplicationDays: 365,
          erasedEnquiries: 1200,
          erasedApplications: 1,
        }),
      ],
    });
    expect(await screen.findByTestId(ids.retentionEnquiries)).toHaveTextContent(
      'Erased 24 months after closing',
    );
    expect(screen.getByTestId(ids.retentionApplications)).toHaveTextContent(
      'Erased 365 days after closing',
    );
    expect(screen.getByTestId(ids.retentionErased)).toHaveTextContent(
      '1,200 enquiries, 1 application',
    );
  });

  it.each(['5', '121', '6.5', '-6'])('refuses %s months under the field', async (months) => {
    renderWithProviders(<DataRetentionCard />, { apolloMocks: [read()] });
    await edit();
    await typeMonths(months);
    await submit();
    expect(await screen.findByText(/whole number from 6 to 120/)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.retentionReview)).not.toBeInTheDocument();
  });

  it('asks once more with the number of rows before it saves a period', async () => {
    renderWithProviders(<DataRetentionCard />, {
      // The answer of the save fills the card: the setting is read once.
      apolloMocks: [read(), preview(YEAR), update(YEAR)],
    });
    await edit();
    await typeMonths('12');
    await submit();
    const dialog = await screen.findByTestId(ids.retentionReview);
    expect(dialog).toHaveTextContent('over the next nightly runs: 12 enquiries and 1 application.');
    expect(screen.getByTestId(ids.retentionReviewPeriods)).toHaveTextContent(
      'Closed enquiries: Erased 12 months after closing',
    );
    expect(screen.getByTestId(ids.retentionReviewPeriods)).toHaveTextContent(
      'Applications without admission: Kept.',
    );
    expect(dialog).toHaveTextContent('cannot be brought back');

    await userEvent.click(screen.getByTestId(ids.retentionConfirmBtn));
    expect(await screen.findByTestId(ids.retentionEnquiries)).toHaveTextContent('12 months');
    expect(toast.success).toHaveBeenCalledWith('Setting saved');
  });

  it('saves nothing when the second look is left', async () => {
    renderWithProviders(<DataRetentionCard />, { apolloMocks: [read(), preview(YEAR)] });
    await edit();
    await typeMonths('12');
    await submit();
    await userEvent.click(await screen.findByTestId(ids.retentionReviewBackBtn));
    await waitFor(() => expect(screen.queryByTestId(ids.retentionReview)).not.toBeInTheDocument());
    expect(screen.getByTestId(ids.retentionMonthsInput)).toHaveValue(12);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('switches off at once when both fields are empty', async () => {
    renderWithProviders(<DataRetentionCard />, {
      apolloMocks: [read(YEAR), update(NONE, YEAR)],
    });
    await edit();
    await userEvent.clear(screen.getByTestId(ids.retentionMonthsInput));
    await submit();
    expect(await screen.findByTestId(ids.retentionEnquiries)).toHaveTextContent('Kept.');
    expect(screen.queryByTestId(ids.retentionReview)).not.toBeInTheDocument();
  });

  it.each([
    ['DATA_RETENTION_INVALID', 'A period is too short or too long.'],
    ['CONCURRENT_MODIFICATION', 'Someone changed the periods after you opened this form.'],
  ])('keeps the refusal %s in the form', async (code, copy) => {
    renderWithProviders(<DataRetentionCard />, {
      apolloMocks: [read(), preview(YEAR), { ...update(YEAR), result: refusal(code) }],
    });
    await edit();
    await typeMonths('12');
    await submit();
    await userEvent.click(await screen.findByTestId(ids.retentionConfirmBtn));
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(copy);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('offers no change in an impersonation session', async () => {
    auth.isImpersonated = true;
    renderWithProviders(<DataRetentionCard />, { apolloMocks: [read()] });
    expect(await screen.findByTestId(ids.retentionImpersonated)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.retentionEditBtn)).not.toBeInTheDocument();
    auth.isImpersonated = false;
  });

  it('keeps a failed second look in the form', async () => {
    renderWithProviders(<DataRetentionCard />, {
      apolloMocks: [
        read(),
        {
          request: { query: DATA_RETENTION_PREVIEW, variables: { input: YEAR } },
          error: new Error('offline'),
        },
      ],
    });
    await edit();
    await typeMonths('12');
    await submit();
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(
      'The setting was not saved',
    );
  });

  it('offers to load again after a failure', async () => {
    renderWithProviders(<DataRetentionCard />, {
      apolloMocks: [{ request: { query: DATA_RETENTION }, error: new Error('offline') }, read()],
    });
    await screen.findByTestId(ids.retentionError);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId(ids.retentionEnquiries)).toBeInTheDocument();
  });
});

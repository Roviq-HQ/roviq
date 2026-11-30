import { useApolloClient } from '@apollo/client/react';
import { ERASURE_ROW_KEYS, RECOMMENDED_ERASURE_ROWS } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DATA_ERASURE_AVAILABILITY,
  DATA_ERASURE_POLICY,
  type ErasureSetup,
  SAVE_DATA_ERASURE_POLICY,
} from '../erasure-queries';
import { ErasureSetupCard } from '../erasure-setup-card';

const auth = vi.hoisted(() => ({ isImpersonated: false }));
vi.mock('@roviq/auth', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ids = testIds.instituteErasureSetup;
const rows = (changes: Partial<typeof RECOMMENDED_ERASURE_ROWS> = {}) =>
  ERASURE_ROW_KEYS.map((key) => ({ key, ...RECOMMENDED_ERASURE_ROWS[key], ...changes[key] }));
const setup = (version = 1, changes = {}): ErasureSetup => ({
  __typename: 'ErasurePolicy',
  version,
  savedAt: '2026-11-30T06:00:00.000Z',
  savedBy: {
    __typename: 'ErasurePerson',
    firstName: { en: 'Asha' },
    lastName: null,
    admissionNumber: null,
  },
  rows: rows(changes).map((row) => ({ __typename: 'ErasureRowChoice' as const, ...row })),
});
const policy = (value: ErasureSetup | null) => ({
  request: { query: DATA_ERASURE_POLICY },
  result: { data: { dataErasurePolicy: value } },
});
const availability = (executionEnabled = true) => ({
  request: { query: DATA_ERASURE_AVAILABILITY },
  result: {
    data: {
      dataErasureAvailability: {
        __typename: 'DataErasureAvailability',
        executionEnabled,
        policySet: true,
      },
    },
  },
  maxUsageCount: 5,
});
const save = (changes: object, expectedVersion: number, result: object) => ({
  request: {
    query: SAVE_DATA_ERASURE_POLICY,
    variables: { input: { rows: rows(changes), expectedVersion } },
  },
  result,
});
const render = (mocks: object[], abilityRules?: Parameters<typeof renderWithProviders>[1]) =>
  renderWithProviders(<ErasureSetupCard />, {
    apolloMocks: [availability(), ...mocks] as never[],
    ...abilityRules,
  });
const box = (id: string) => screen.getByTestId(id);
const CLERK = {
  abilityRules: [{ action: 'read' as const, subject: 'DataErasureRequest' as const }],
};

beforeEach(() => {
  auth.isImpersonated = false;
  vi.clearAllMocks();
});

describe('erasure setup card', () => {
  it('fills in the recommended setup before the first save and says nothing is saved', async () => {
    render([policy(null)]);
    expect(await screen.findByTestId(ids.status)).toHaveTextContent('Not set up yet');
    expect(box(ids.unsavedNotice)).toHaveTextContent('recommended setup is filled in');
    expect(box(ids.enrolledCheckbox('PHOTO'))).toBeChecked();
    expect(box(ids.enrolledCheckbox('ADDRESSES'))).not.toBeChecked();
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeChecked();
  });

  it('ticks after leaving with while enrolled, and holds it', async () => {
    render([policy(setup(1, { ADDRESSES: { enrolled: false, left: false } }))]);
    await userEvent.click(await screen.findByTestId(ids.enrolledCheckbox('ADDRESSES')));
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeChecked();
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeDisabled();
    await userEvent.click(box(ids.enrolledCheckbox('ADDRESSES')));
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeEnabled();
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeChecked();
  });

  it('names every checkbox by its data and its column', async () => {
    render([policy(setup())]);
    expect(
      await screen.findByRole('checkbox', { name: 'Erase while enrolled: Addresses' }),
    ).toBeInTheDocument();
    const names = screen.getAllByRole('checkbox').map((el) => el.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(ERASURE_ROW_KEYS.length * 2);
  });

  it('asks once more, says what changes, and shows the saved version without a reload', async () => {
    const changes = { ADDRESSES: { enrolled: true, left: true } };
    render([
      policy(setup(1)),
      save(changes, 1, { data: { saveDataErasurePolicy: setup(2, changes) } }),
    ]);
    await userEvent.click(await screen.findByTestId(ids.enrolledCheckbox('ADDRESSES')));
    expect(box(ids.unsavedNotice)).toHaveTextContent('not saved');
    await userEvent.click(box(ids.saveBtn));
    const dialog = await screen.findByTestId(ids.confirmDialog);
    expect(dialog).toHaveTextContent(
      '1 kind of data will now be erased while a student is enrolled',
    );
    expect(dialog).toHaveTextContent('already approved are not affected');
    await userEvent.click(box(ids.confirmBtn));
    await waitFor(() => expect(box(ids.status)).toHaveTextContent('Version 2'));
    expect(box(ids.status)).toHaveTextContent('by Asha');
    expect(toast.success).toHaveBeenCalledWith('Setup saved');
    expect(screen.queryByTestId(ids.unsavedNotice)).not.toBeInTheDocument();
    expect(
      within(box(ids.recommendedRow('ADDRESSES'))).getByText('Your setup differs'),
    ).toBeInTheDocument();
    expect(box(ids.recommendedRow('PHOTO'))).not.toHaveTextContent('differs');
  });

  it('fills the recommended setup without saving it', async () => {
    render([policy(setup(3, { PHOTO: { enrolled: false, left: false } }))]);
    expect(await screen.findByTestId(ids.enrolledCheckbox('PHOTO'))).not.toBeChecked();
    await userEvent.click(box(ids.useRecommendedBtn));
    expect(box(ids.enrolledCheckbox('PHOTO'))).toBeChecked();
    expect(box(ids.status)).toHaveTextContent('Version 3');
    expect(box(ids.unsavedNotice)).toBeInTheDocument();
  });

  it.each([
    ['CONCURRENT_MODIFICATION', 'Someone saved the setup'],
    ['ERASURE_POLICY_INVALID', 'The setup is incomplete'],
  ])('keeps the refusal %s in the form', async (code, text) => {
    render([
      policy(setup(1)),
      save({}, 1, { errors: [new GraphQLError('refused', { extensions: { code } })] }),
    ]);
    await userEvent.click(await screen.findByTestId(ids.saveBtn));
    await userEvent.click(await screen.findByTestId(ids.confirmBtn));
    expect(await within(box(ids.form)).findByRole('alert')).toHaveTextContent(text);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says on the first save what it will erase', async () => {
    render([policy(null)]);
    await userEvent.click(await screen.findByTestId(ids.saveBtn));
    const dialog = await screen.findByTestId(ids.confirmDialog);
    expect(dialog).toHaveTextContent(
      '5 kinds of data will now be erased while a student is enrolled.',
    );
    expect(dialog).toHaveTextContent('11 kinds of data will now be erased after a student leaves.');
  });

  it('keeps unsaved ticks when another admin saved, and says so', async () => {
    render([
      policy(setup(1)),
      save({ ADDRESSES: { enrolled: false, left: false } }, 1, {
        errors: [new GraphQLError('refused', { extensions: { code: 'CONCURRENT_MODIFICATION' } })],
      }),
      policy(setup(2, { NOTIFICATIONS: { enrolled: false, left: false } })),
    ]);
    await userEvent.click(await screen.findByTestId(ids.leftCheckbox('ADDRESSES')));
    await userEvent.click(box(ids.saveBtn));
    await userEvent.click(await screen.findByTestId(ids.confirmBtn));
    expect(await screen.findByTestId(ids.newerNotice)).toHaveTextContent('not saved');
    expect(box(ids.leftCheckbox('ADDRESSES'))).not.toBeChecked();
    expect(box(ids.leftCheckbox('NOTIFICATIONS'))).toBeChecked();
    await userEvent.click(box(ids.loadNewerBtn));
    await waitFor(() => expect(box(ids.leftCheckbox('NOTIFICATIONS'))).not.toBeChecked());
    expect(box(ids.leftCheckbox('ADDRESSES'))).toBeChecked();
    expect(screen.queryByTestId(ids.newerNotice)).not.toBeInTheDocument();
  });

  it('takes over a newer setup while nothing is changed', async () => {
    const Refresh = () => {
      const client = useApolloClient();
      return (
        <button
          type="button"
          onClick={() => void client.refetchQueries({ include: [DATA_ERASURE_POLICY] })}
        >
          refresh
        </button>
      );
    };
    renderWithProviders(
      <>
        <Refresh />
        <ErasureSetupCard />
      </>,
      {
        apolloMocks: [
          availability(),
          policy(setup(1)),
          policy(setup(2, { NOTIFICATIONS: { enrolled: false, left: false } })),
        ] as never[],
      },
    );
    await screen.findByTestId(ids.form);
    await userEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(box(ids.leftCheckbox('NOTIFICATIONS'))).not.toBeChecked());
    expect(screen.queryByTestId(ids.unsavedNotice)).not.toBeInTheDocument();
  });

  it('is read only for a clerk, with the saved choice, the recommended setup and what is kept', async () => {
    render([policy(setup(2, { ADDRESSES: { enrolled: false, left: false } }))], CLERK);
    expect(await screen.findByTestId(ids.readOnly)).toHaveTextContent('Only an institute admin');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.saveBtn)).not.toBeInTheDocument();
    expect(box(ids.row('ADDRESSES'))).toHaveTextContent(/No.*No/);
    expect(box(ids.recommendedTable)).toBeInTheDocument();
    expect(box(ids.alwaysKeptList)).toHaveTextContent('Part of the admission register');
  });

  it('is read only while viewing as someone else', async () => {
    auth.isImpersonated = true;
    render([policy(setup())]);
    expect(await screen.findByTestId(ids.readOnly)).toHaveTextContent('view as someone else');
    expect(screen.queryByTestId(ids.form)).not.toBeInTheDocument();
  });

  it('says that erasing is off and still lets the admin set it up', async () => {
    renderWithProviders(<ErasureSetupCard />, {
      apolloMocks: [availability(false), policy(setup())] as never[],
    });
    expect(await screen.findByTestId(ids.offNotice)).toHaveTextContent('not switched on yet');
    expect(box(ids.saveBtn)).toBeEnabled();
  });

  it('offers a retry when the setup cannot be loaded', async () => {
    render([
      { request: { query: DATA_ERASURE_POLICY }, error: new Error('offline') },
      policy(setup()),
    ]);
    const error = await screen.findByTestId(ids.loadError);
    await userEvent.click(within(error).getByRole('button'));
    expect(await screen.findByTestId(ids.status)).toHaveTextContent('Version 1');
  });
});

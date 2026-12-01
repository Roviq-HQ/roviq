import '@testing-library/jest-dom/vitest';
import assert from 'node:assert';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/resellerInstitutes.json';

const createRequestMock = vi.fn();

vi.mock('../../use-reseller-institutes', () => ({
  useResellerCreateInstituteRequest: () => [createRequestMock, { loading: false }],
}));

vi.mock('../../use-reseller-groups', () => ({
  useResellerGroupOptions: () => ({
    options: [{ value: 'g1', label: 'Sunrise Trust' }],
    loading: false,
  }),
  useResellerGroupName: () => ({ name: null, isGone: false }),
}));

const pushMock = vi.fn();
vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return {
    ...actual,
    useRouter: () => ({ push: pushMock, back: vi.fn(), replace: vi.fn() }),
  };
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import ResellerCreateInstitutePage from '../page';

const copy = messagesEn.create;

async function fillAndSubmit(more?: () => Promise<void>) {
  renderWithProviders(<ResellerCreateInstitutePage />);
  const name = screen
    .getAllByRole('textbox')
    .find((el) => (el as HTMLInputElement).name === 'name.en');
  assert(name);
  await userEvent.type(name, 'Sunrise Academy');
  await userEvent.type(screen.getByLabelText(copy.code), 'SUN-01');
  await userEvent.type(screen.getByLabelText(copy.phoneNumber), '9876512399');
  await userEvent.click(screen.getByLabelText(copy.departmentOptions.PRIMARY));
  await userEvent.type(screen.getByLabelText(copy.firstAdmin.firstName), 'Meera');
  await userEvent.type(screen.getByLabelText(copy.firstAdmin.email), 'meera@sunrise.example');
  await userEvent.type(screen.getByLabelText(copy.firstAdmin.phone), '9812345678');
  await more?.();
  await userEvent.click(screen.getByRole('button', { name: copy.submit }));
}

function graphQLError(code: string) {
  return new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: { code } }],
  });
}

describe('ResellerCreateInstitutePage', () => {
  beforeEach(() => {
    createRequestMock.mockReset();
    pushMock.mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('sends the phone with GraphQL field names and enum board and departments', async () => {
    createRequestMock.mockResolvedValue({
      data: { resellerCreateInstituteRequest: { id: 'i-1' } },
    });

    await fillAndSubmit();

    await waitFor(() => expect(createRequestMock).toHaveBeenCalledTimes(1));
    const input = createRequestMock.mock.calls[0]?.[0]?.variables?.input;
    assert(input);
    expect(input.board).toBe('CBSE');
    expect(input.departments).toEqual(['PRIMARY']);
    expect(input.firstAdmin).toEqual({
      firstName: 'Meera',
      lastName: undefined,
      email: 'meera@sunrise.example',
      phone: '9812345678',
    });
    expect(input.contact).toEqual({
      phones: [
        {
          countryCode: '+91',
          number: '9876512399',
          isPrimary: true,
          isWhatsappEnabled: true,
          label: '',
        },
      ],
      emails: [],
    });
    expect(pushMock).toHaveBeenCalledWith('/institutes');
  });

  it('sends the chosen group, and shows a refused one under the field', async () => {
    createRequestMock.mockRejectedValue(graphQLError('INSTITUTE_GROUP_NOT_FOUND'));
    await fillAndSubmit(async () => {
      await userEvent.click(screen.getByTestId(testIds.resellerInstitutes.newGroup));
      await userEvent.click(screen.getByTestId(testIds.searchCombobox.option('g1')));
    });

    await waitFor(() => expect(createRequestMock).toHaveBeenCalledTimes(1));
    expect(createRequestMock.mock.calls[0]?.[0]?.variables?.input.groupId).toBe('g1');
    expect(await screen.findAllByText(copy.errors.groupNotFound)).not.toHaveLength(0);
  });

  it('shows translated copy for a rejected request, never the server message', async () => {
    createRequestMock.mockRejectedValue(graphQLError('BAD_REQUEST'));

    await fillAndSubmit();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(copy.error, {
        description: copy.errors.invalidInput,
      }),
    );
  });

  it('marks the code as taken when the slug or code already exists', async () => {
    createRequestMock.mockRejectedValue(graphQLError('SLUG_DUPLICATE'));

    await fillAndSubmit();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.codeDuplicate));
    expect(await screen.findAllByText(copy.codeDuplicate)).not.toHaveLength(0);
  });

  it('marks the first admin email when no account can be resolved from it', async () => {
    createRequestMock.mockRejectedValue(graphQLError('INSTITUTE_ADMIN_UNAVAILABLE'));

    await fillAndSubmit();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.firstAdmin.unavailable));
    const email = screen.getByLabelText(copy.firstAdmin.email);
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(await screen.findAllByText(copy.firstAdmin.unavailable)).not.toHaveLength(0);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('does not submit with an invalid first admin email', async () => {
    renderWithProviders(<ResellerCreateInstitutePage />);
    const name = screen
      .getAllByRole('textbox')
      .find((el) => (el as HTMLInputElement).name === 'name.en');
    assert(name);
    await userEvent.type(name, 'Sunrise Academy');
    await userEvent.type(screen.getByLabelText(copy.code), 'SUN-02');
    await userEvent.type(screen.getByLabelText(copy.phoneNumber), '9876512399');
    await userEvent.type(screen.getByLabelText(copy.firstAdmin.firstName), 'Meera');
    await userEvent.type(screen.getByLabelText(copy.firstAdmin.email), 'not-an-email');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: copy.submit }));

    expect(await screen.findByText(copy.firstAdmin.emailInvalid)).toBeInTheDocument();
    expect(createRequestMock).not.toHaveBeenCalled();
  });

  it('shows the length error for an 11-digit first admin mobile instead of cutting it', async () => {
    renderWithProviders(<ResellerCreateInstitutePage />);
    const phone = screen.getByLabelText(copy.firstAdmin.phone);
    await userEvent.type(phone, '98765432101');
    await userEvent.tab();

    expect(phone).toHaveValue('98765432101');
    expect(await screen.findByText(copy.firstAdmin.phoneInvalid)).toBeInTheDocument();
  });
});

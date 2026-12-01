import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/resellerInstitutes.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return {
    ...actual,
    useParams: () => ({ id: 'g1' }),
    useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  };
});

const mocks = vi.hoisted(() => ({ group: vi.fn(), list: vi.fn() }));
vi.mock('../../institutes/use-reseller-groups', () => ({ useResellerGroup: mocks.group }));
vi.mock('../../institutes/use-reseller-institutes', () => ({ useResellerInstitutes: mocks.list }));

import ResellerInstituteGroupPage from '../[id]/page';

const ids = testIds.resellerGroups;
const copy = messages.groups;

const GROUP = {
  id: 'g1',
  name: 'Sunrise Trust',
  code: 'sunrise',
  type: 'TRUST',
  status: 'ACTIVE',
  registrationNumber: 'REG-1',
  registrationState: 'HARYANA',
  resellerId: 'r1',
  instituteCount: 2,
};

beforeEach(() => {
  mocks.group.mockReturnValue({ group: GROUP, loading: false, refetch: vi.fn() });
  mocks.list.mockReturnValue({
    institutes: [],
    totalCount: 0,
    hasNextPage: false,
    loading: false,
    loadMore: vi.fn(),
    refetch: vi.fn(),
  });
});

describe('ResellerInstituteGroupPage (ROV-196)', () => {
  it('shows the group and asks for its institutes', () => {
    renderWithProviders(<ResellerInstituteGroupPage />);

    expect(screen.getByTestId(ids.detailTitle)).toHaveTextContent('Sunrise Trust');
    for (const text of ['sunrise', copy.types.TRUST, 'REG-1', 'Haryana', copy.detail.you]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(mocks.list).toHaveBeenCalledWith({ groupId: 'g1' });
    expect(screen.getByText(copy.addInstitute.noMembers)).toBeInTheDocument();
  });

  it('says who manages a platform group', () => {
    mocks.group.mockReturnValue({ group: { ...GROUP, resellerId: null }, loading: false });
    renderWithProviders(<ResellerInstituteGroupPage />);

    expect(screen.getByText(copy.managedByPlatform)).toBeInTheDocument();
  });

  it('says that the group is not there, with nothing to retry', () => {
    mocks.group.mockReturnValue({
      loading: false,
      error: new CombinedGraphQLErrors({
        errors: [{ message: 'raw', extensions: { code: 'INSTITUTE_GROUP_NOT_FOUND' } }],
      }),
    });
    renderWithProviders(<ResellerInstituteGroupPage />);

    expect(screen.getByTestId(ids.detailProblem)).toHaveTextContent(copy.detail.notFound);
    expect(screen.queryByTestId(ids.detailRetryBtn)).not.toBeInTheDocument();
  });

  it('offers to load again after a failed load', async () => {
    const refetch = vi.fn();
    mocks.group.mockReturnValue({ loading: false, error: new Error('x'), refetch });
    renderWithProviders(<ResellerInstituteGroupPage />);

    expect(screen.getByTestId(ids.detailProblem)).toHaveTextContent(copy.detail.loadFailed);
    await userEvent.click(screen.getByTestId(ids.detailRetryBtn));
    expect(refetch).toHaveBeenCalled();
  });
});

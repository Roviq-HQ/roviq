/**
 * ROV-274: the clearance desk lists the TC requests waiting for the departments the signed-in
 * person decides for; a role that decides for none sees why it cannot use the page.
 */
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../messages/en/certificates.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { TcClearanceRequestNode } from '../use-certificates';

const desk = vi.hoisted(() => ({
  requests: [] as TcClearanceRequestNode[],
  loading: false,
  error: undefined as Error | undefined,
  refetch: vi.fn(),
  skipped: [] as Array<boolean | undefined>,
}));
vi.mock('../use-certificates', () => ({
  useTcClearanceRequests: (options?: { skip?: boolean }) => {
    desk.skipped.push(options?.skip);
    return desk;
  },
  useRecordTcClearance: () => [vi.fn(), { loading: false }],
  useOverrideTcClearance: () => [vi.fn(), { loading: false }],
}));

import TcClearanceDeskPage from '../tc-clearance/page';

const ids = testIds.instituteTcClearanceDesk;
const copy = messagesEn.clearanceDesk;

const LIBRARIAN: RawRuleOf<AppAbility>[] = [
  { action: 'update', subject: 'TcClearance', conditions: { department: 'LIBRARY' } },
];

const REQUEST: TcClearanceRequestNode = {
  id: 'tc-7',
  studentProfileId: 'student-7',
  studentFirstName: { en: 'Asha' },
  studentLastName: { en: 'Verma' },
  admissionNumber: 'ADM-0042',
  standardName: { en: 'Class 8' },
  sectionName: { en: 'A' },
  reason: 'Family moving to Pune',
  requestedAt: '2026-12-01T09:00:00.000Z',
  clearances: [
    {
      department: 'LIBRARY',
      cleared: false,
      decided: false,
      overridden: false,
      by: null,
      byFirstName: null,
      byLastName: null,
      at: null,
      notes: null,
    },
  ],
};

beforeEach(() => {
  desk.requests = [];
  desk.loading = false;
  desk.error = undefined;
  desk.refetch.mockReset();
  desk.skipped = [];
});

describe('TcClearanceDeskPage (component)', () => {
  it('lists a waiting request with the student, the request and the department’s actions', () => {
    desk.requests = [REQUEST];
    renderWithProviders(<TcClearanceDeskPage />, { abilityRules: LIBRARIAN });

    const card = screen.getByTestId(ids.request('tc-7'));
    expect(within(card).getByText('Asha Verma')).toBeInTheDocument();
    expect(
      within(card).getByText('Admission no. ADM-0042 · Class 8 – A · Requested on 01/12/2026'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Family moving to Pune')).toBeInTheDocument();
    expect(
      within(card).getByTestId(testIds.instituteCertificatesTc.clearBtn('tc-7', 'LIBRARY')),
    ).toBeInTheDocument();
    // A librarian cannot read TCs, so the link to the full request is not offered.
    expect(screen.queryByTestId(ids.openTcLink('tc-7'))).not.toBeInTheDocument();
  });

  it('links to the TC request for a role that can read TCs', () => {
    desk.requests = [REQUEST];
    renderWithProviders(<TcClearanceDeskPage />, {
      abilityRules: [...LIBRARIAN, { action: 'read', subject: 'TC' }],
    });

    expect(screen.getByTestId(ids.openTcLink('tc-7'))).toHaveAttribute(
      'href',
      '/en/certificates/tc/tc-7',
    );
  });

  it('says when no request is waiting', () => {
    renderWithProviders(<TcClearanceDeskPage />, { abilityRules: LIBRARIAN });

    expect(screen.getByTestId(ids.empty)).toHaveTextContent(copy.empty);
  });

  it('offers a retry when the requests cannot be loaded', async () => {
    desk.error = new Error('network down');
    renderWithProviders(<TcClearanceDeskPage />, { abilityRules: LIBRARIAN });

    expect(screen.getByTestId(ids.loadError)).toHaveTextContent(copy.loadError);
    await userEvent.click(screen.getByTestId(ids.retryBtn));
    expect(desk.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows a role that decides for no department why, and asks for nothing', () => {
    renderWithProviders(<TcClearanceDeskPage />, {
      abilityRules: [{ action: 'read', subject: 'TC' }],
    });

    expect(screen.getByTestId(ids.accessDenied)).toHaveTextContent(copy.accessDenied);
    expect(new Set(desk.skipped)).toEqual(new Set([true]));
  });
});

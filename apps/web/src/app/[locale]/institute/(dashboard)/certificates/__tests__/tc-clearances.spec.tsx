/**
 * ROV-274: each department's decision on a TC request is recorded by hand. A department's staff
 * decide only for their own department, the principal may clear in its place with a reason, and
 * nothing can be decided once the request has left CLEARANCE_PENDING.
 */

import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import { type AppAbility, ErrorCode, type TcStatus } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../messages/en/certificates.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { TcClearanceEntry } from '../use-certificates';

const record = vi.fn();
const override = vi.fn();
vi.mock('../use-certificates', () => ({
  useRecordTcClearance: () => [record, { loading: false }],
  useOverrideTcClearance: () => [override, { loading: false }],
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { TcClearances } from '../tc-clearances';

const ids = testIds.instituteCertificatesTc;
const copy = messagesEn.tc;

const EMPTY: Omit<TcClearanceEntry, 'department'> = {
  cleared: false,
  decided: false,
  overridden: false,
  by: null,
  byFirstName: null,
  byLastName: null,
  at: null,
  notes: null,
};

const CLEARANCES: TcClearanceEntry[] = [
  {
    ...EMPTY,
    department: 'ACCOUNTS',
    decided: true,
    by: 'user-2',
    byFirstName: { en: 'Meena' },
    byLastName: { en: 'Rao' },
    at: '2026-12-01T10:00:00.000Z',
    notes: 'Fees for November due',
  },
  { ...EMPTY, department: 'LIBRARY' },
  {
    ...EMPTY,
    department: 'TRANSPORT',
    cleared: true,
    decided: true,
    by: 'user-3',
    at: '2026-12-02T10:00:00.000Z',
  },
  {
    ...EMPTY,
    department: 'HOSTEL',
    cleared: true,
    decided: true,
    overridden: true,
    by: 'user-1',
    at: '2026-12-03T10:00:00.000Z',
    notes: 'Room handed back to the warden in person',
  },
];

const LIBRARIAN: RawRuleOf<AppAbility>[] = [
  { action: 'update', subject: 'TcClearance', conditions: { department: 'LIBRARY' } },
];
const PRINCIPAL: RawRuleOf<AppAbility>[] = [
  { action: 'manage', subject: 'TC' },
  { action: 'manage', subject: 'TcClearance' },
];

function renderList(abilityRules: RawRuleOf<AppAbility>[], status: TcStatus = 'CLEARANCE_PENDING') {
  return renderWithProviders(<TcClearances tcId="tc-1" status={status} clearances={CLEARANCES} />, {
    abilityRules,
  });
}

const queryButton = (key: 'clearBtn' | 'holdBtn' | 'overrideBtn', department: string) =>
  screen.queryByTestId(ids[key]('tc-1', department));

function graphQLError(code: string) {
  return new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: { code } }],
  });
}

async function openDialog(key: 'clearBtn' | 'holdBtn' | 'overrideBtn', department: string) {
  const button = queryButton(key, department);
  if (!button) throw new Error(`${key} for ${department} is not shown`);
  await userEvent.click(button);
  return screen.findByTestId(ids.clearanceDialog);
}

beforeEach(() => {
  record.mockReset();
  override.mockReset();
  record.mockResolvedValue({ data: {} });
  override.mockResolvedValue({ data: {} });
});

describe('TcClearances (component)', () => {
  it('shows each department with its state, who decided and the note', () => {
    renderList(LIBRARIAN);

    const state = (department: string) =>
      screen.getByTestId(ids.clearanceState('tc-1', department));
    expect(state('ACCOUNTS')).toHaveTextContent(copy.clearanceStatus.onHold);
    expect(state('LIBRARY')).toHaveTextContent(copy.clearanceStatus.waiting);
    expect(state('TRANSPORT')).toHaveTextContent(copy.clearanceStatus.cleared);
    expect(state('HOSTEL')).toHaveTextContent(copy.clearanceStatus.overridden);

    const accounts = screen.getByTestId(ids.clearanceItem('tc-1', 'ACCOUNTS'));
    expect(within(accounts).getByText('Accounts')).toBeInTheDocument();
    expect(within(accounts).getByText('Meena Rao on 01/12/2026')).toBeInTheDocument();
    expect(within(accounts).getByText('Fees for November due')).toBeInTheDocument();
    // No name was resolved for this decider: the date alone.
    const transport = screen.getByTestId(ids.clearanceItem('tc-1', 'TRANSPORT'));
    expect(within(transport).getByText('On 02/12/2026')).toBeInTheDocument();
  });

  it('offers a librarian Clear and Put on hold for the library only, and no override', () => {
    renderList(LIBRARIAN);

    expect(queryButton('clearBtn', 'LIBRARY')).toBeInTheDocument();
    expect(queryButton('holdBtn', 'LIBRARY')).toBeInTheDocument();
    for (const department of ['ACCOUNTS', 'TRANSPORT', 'HOSTEL']) {
      expect(queryButton('clearBtn', department)).not.toBeInTheDocument();
      expect(queryButton('holdBtn', department)).not.toBeInTheDocument();
    }
    for (const department of ['ACCOUNTS', 'LIBRARY', 'TRANSPORT', 'HOSTEL']) {
      expect(queryButton('overrideBtn', department)).not.toBeInTheDocument();
    }
  });

  it('offers the principal the override on the entries not yet cleared only', () => {
    renderList(PRINCIPAL);

    expect(queryButton('overrideBtn', 'ACCOUNTS')).toBeInTheDocument();
    expect(queryButton('overrideBtn', 'LIBRARY')).toBeInTheDocument();
    expect(queryButton('overrideBtn', 'TRANSPORT')).not.toBeInTheDocument();
    expect(queryButton('overrideBtn', 'HOSTEL')).not.toBeInTheDocument();
    // A rule that names no department decides for none: the override is the principal's way.
    expect(queryButton('clearBtn', 'ACCOUNTS')).not.toBeInTheDocument();
    expect(queryButton('holdBtn', 'ACCOUNTS')).not.toBeInTheDocument();
    // A principal's override is not put on hold again.
    expect(queryButton('holdBtn', 'HOSTEL')).not.toBeInTheDocument();
  });

  it('offers the department no decision on an entry the principal cleared', () => {
    renderList([
      { action: 'update', subject: 'TcClearance', conditions: { department: 'HOSTEL' } },
    ]);

    expect(queryButton('clearBtn', 'HOSTEL')).not.toBeInTheDocument();
    expect(queryButton('holdBtn', 'HOSTEL')).not.toBeInTheDocument();
    expect(queryButton('overrideBtn', 'HOSTEL')).not.toBeInTheDocument();
  });

  it('offers no decision once the request has left clearance', () => {
    renderList(PRINCIPAL, 'GENERATED');

    for (const department of ['ACCOUNTS', 'LIBRARY', 'TRANSPORT', 'HOSTEL']) {
      expect(queryButton('clearBtn', department)).not.toBeInTheDocument();
      expect(queryButton('holdBtn', department)).not.toBeInTheDocument();
      expect(queryButton('overrideBtn', department)).not.toBeInTheDocument();
    }
    expect(screen.queryByText(copy.clearance.waitingHint)).not.toBeInTheDocument();
  });

  it('clears without a note and sends no note', async () => {
    renderList(LIBRARIAN);
    const dialog = await openDialog('clearBtn', 'LIBRARY');

    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith({
      variables: { input: { tcId: 'tc-1', department: 'LIBRARY', cleared: true, note: null } },
    });
    expect(toast.success).toHaveBeenCalledWith('Library cleared the request.');
    await waitFor(() => expect(screen.queryByTestId(ids.clearanceDialog)).not.toBeInTheDocument());
  });

  it('refuses a hold without a note and sends nothing', async () => {
    renderList(LIBRARIAN);
    const dialog = await openDialog('holdBtn', 'LIBRARY');

    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    expect(await within(dialog).findByText(copy.clearance.validation.noteRequired)).toBeVisible();
    expect(record).not.toHaveBeenCalled();
  });

  it('records a hold with its trimmed note', async () => {
    renderList(LIBRARIAN);
    const dialog = await openDialog('holdBtn', 'LIBRARY');

    await userEvent.type(
      within(dialog).getByTestId(ids.clearanceNoteInput),
      '  Two books not returned  ',
    );
    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith({
      variables: {
        input: {
          tcId: 'tc-1',
          department: 'LIBRARY',
          cleared: false,
          note: 'Two books not returned',
        },
      },
    });
  });

  it('refuses an override reason shorter than 10 characters', async () => {
    renderList(PRINCIPAL);
    const dialog = await openDialog('overrideBtn', 'ACCOUNTS');

    await userEvent.type(within(dialog).getByTestId(ids.clearanceNoteInput), 'Waived');
    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    expect(await within(dialog).findByText(copy.clearance.validation.reasonTooShort)).toBeVisible();
    expect(override).not.toHaveBeenCalled();
  });

  it('sends the principal’s override with its reason', async () => {
    renderList(PRINCIPAL);
    const dialog = await openDialog('overrideBtn', 'ACCOUNTS');

    await userEvent.type(
      within(dialog).getByTestId(ids.clearanceNoteInput),
      'Dues waived by the managing committee',
    );
    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    await waitFor(() => expect(override).toHaveBeenCalledTimes(1));
    expect(override).toHaveBeenCalledWith({
      variables: {
        input: {
          tcId: 'tc-1',
          department: 'ACCOUNTS',
          reason: 'Dues waived by the managing committee',
        },
      },
    });
    expect(record).not.toHaveBeenCalled();
  });

  it.each([
    [ErrorCode.TC_NOT_AWAITING_CLEARANCE, copy.errors.notAwaitingClearance],
    [ErrorCode.TC_CLEARANCE_DEPARTMENT_NOT_ON_REQUEST, copy.errors.departmentNotOnRequest],
    [ErrorCode.FORBIDDEN, copy.errors.forbidden],
    [ErrorCode.TC_NOT_FOUND, copy.errors.notFound],
  ])('shows the copy for %s inside the dialog, not the server text', async (code, text) => {
    record.mockRejectedValue(graphQLError(code));
    renderList(LIBRARIAN);
    const dialog = await openDialog('clearBtn', 'LIBRARY');

    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    expect(await within(dialog).findByText(text)).toBeVisible();
    expect(within(dialog).getByText(copy.clearance.dialog.clear.error)).toBeVisible();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows the copy for an entry already cleared when the principal overrides it', async () => {
    override.mockRejectedValue(graphQLError(ErrorCode.TC_CLEARANCE_ALREADY_CLEARED));
    renderList(PRINCIPAL);
    const dialog = await openDialog('overrideBtn', 'LIBRARY');

    await userEvent.type(
      within(dialog).getByTestId(ids.clearanceNoteInput),
      'Books returned to the principal directly',
    );
    await userEvent.click(within(dialog).getByTestId(ids.clearanceSubmitBtn));

    expect(await within(dialog).findByText(copy.errors.alreadyCleared)).toBeVisible();
  });
});

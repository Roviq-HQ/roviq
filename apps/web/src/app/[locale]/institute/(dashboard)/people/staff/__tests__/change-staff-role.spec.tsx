import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { AbilityRule } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import errorEn from '../../../../../../../../messages/en/error.json';
import staffEn from '../../../../../../../../messages/en/staff.json';
import { ChangeStaffRoleButton } from '../change-staff-role';

const { instituteStaff: ids } = testIds;

const ROLES = [
  { id: 'r-librarian', name: { en: 'librarian' }, isDefault: true },
  { id: 'r-accountant', name: { en: 'accountant' }, isDefault: true },
];
const server = vi.hoisted(() => ({
  roles: [] as { id: string; name: { en: string }; isDefault: boolean }[],
  change: vi.fn(),
  asked: vi.fn(),
}));
vi.mock('../use-staff-role', () => ({
  useAssignableStaffRoles: (id: string, options: { skip?: boolean }) => {
    server.asked(id, options);
    return { roles: options.skip ? [] : server.roles, loading: false };
  },
  useChangeStaffRole: () => [server.change],
}));

const UPDATE_STAFF: AbilityRule[] = [{ action: 'update', subject: 'Staff' }];

const renderButton = (abilityRules = UPDATE_STAFF) =>
  renderWithProviders(
    <ChangeStaffRoleButton staff={{ id: 'staff-1', role: ROLES[0] }} name="Meera" />,
    { abilityRules },
  );

async function chooseAccountant() {
  await userEvent.click(screen.getByTestId(ids.changeRoleBtn));
  await userEvent.click(screen.getByTestId(ids.changeRoleSelect));
  await userEvent.click(await screen.findByRole('option', { name: 'Accountant' }));
  await userEvent.click(screen.getByTestId(ids.changeRoleSubmitBtn));
}

describe('ChangeStaffRoleButton (ROV-341)', () => {
  beforeEach(() => {
    server.roles = ROLES;
    server.change.mockReset();
    server.change.mockResolvedValue({ data: {} });
    server.asked.mockReset();
  });

  it('is hidden when the server allows no role for this person', () => {
    server.roles = [];
    renderButton();

    expect(screen.queryByTestId(ids.changeRoleBtn)).not.toBeInTheDocument();
  });

  it('asks nothing and shows nothing to a role that cannot change staff', () => {
    renderButton([{ action: 'read', subject: 'Staff' }]);

    expect(server.asked).toHaveBeenCalledWith('staff-1', { skip: true });
    expect(screen.queryByTestId(ids.changeRoleBtn)).not.toBeInTheDocument();
  });

  it('says the role now and when a new one applies, and offers only other roles', async () => {
    renderButton();
    await userEvent.click(screen.getByTestId(ids.changeRoleBtn));

    expect(screen.getByTestId(ids.changeRoleDialog)).toHaveTextContent('Role now: Librarian');
    expect(screen.getByTestId(ids.changeRoleDialog)).toHaveTextContent('within 15 minutes');
    await userEvent.click(screen.getByTestId(ids.changeRoleSelect));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Accountant',
    ]);
  });

  it('sends the chosen role and closes', async () => {
    renderButton();
    await chooseAccountant();

    await waitFor(() =>
      expect(server.change).toHaveBeenCalledWith({
        variables: { staffProfileId: 'staff-1', roleId: 'r-accountant' },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId(ids.changeRoleDialog)).not.toBeInTheDocument());
  });

  it('sends nothing without a chosen role', async () => {
    renderButton();
    await userEvent.click(screen.getByTestId(ids.changeRoleBtn));
    await userEvent.click(screen.getByTestId(ids.changeRoleSubmitBtn));

    expect(await screen.findByText(staffEn.role.required)).toBeInTheDocument();
    expect(server.change).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with translated copy when the server refuses', async () => {
    server.change.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'MEMBER_ROLE_PROTECTED' } }],
      }),
    );
    renderButton();
    await chooseAccountant();

    expect(await screen.findByText(errorEn.MEMBER_ROLE_PROTECTED)).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
  });
});

/**
 * Component tests for the staff CREATE page.
 *
 * Mirrors the coverage we applied to the student + guardian create pages:
 *   - rendered fields / section legends / testIds
 *   - shared DraftBanner (via `common.draft.*` copy, not per-namespace keys)
 *   - Zod schema: `dateSchema(errors.dateInvalid)` catches a bad date
 *   - locale-aware router: cancel/back trigger `@roviq/i18n` `useRouter.push`
 *   - i18n bundle hygiene: per-namespace draft keys removed
 */
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import errorEn from '../../../../../../../../messages/en/error.json';
import baseStaffMessages from '../../../../../../../../messages/en/staff.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

// ── next/navigation ───────────────────────────────────────
const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/people/staff/new',
}));

// ── @roviq/i18n (partial mock for the locale-aware router) ───────────────
vi.mock('@roviq/i18n', async () => {
  const actual = await vi.importActual<typeof import('@roviq/i18n')>('@roviq/i18n');
  return {
    ...actual,
    useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  };
});

// ── sonner ────────────────────────────────────────────────
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// ── use-staff hooks ────────────────────────────────────────
interface CreateStaffCall {
  variables: {
    input: {
      firstName: Record<string, string>;
      lastName?: Record<string, string>;
      roleId: string;
      gender?: string;
      dateOfBirth?: string;
      email?: string;
      phone?: string;
      designation?: string;
      department?: string;
      dateOfJoining?: string;
      employmentType?: string;
      specialization?: string;
      employeeId?: string;
      socialCategory?: string;
    };
  };
}

const createStaffMock =
  vi.fn<(args: CreateStaffCall) => Promise<{ data: { createStaffMember: { id: string } } }>>();

vi.mock('../use-staff', () => ({
  useCreateStaffMember: () => [
    (args: CreateStaffCall) => createStaffMock(args),
    { loading: false },
  ],
}));

const ROLES = [
  { id: 'role-librarian', name: { en: 'librarian' }, isDefault: true },
  { id: 'role-own', name: { en: 'Lab volunteer', hi: 'लैब वॉलंटियर' }, isDefault: false },
];
const assignableRoles = vi.fn();
vi.mock('../use-staff-role', () => ({ useAssignableStaffRoles: () => assignableRoles() }));

// Import AFTER mocks so they apply.
import CreateStaffPage from '../new/page';

const staffMessages = baseStaffMessages;

async function pickRole(name = 'Librarian') {
  await userEvent.click(screen.getByTestId('staff-new-role-select'));
  await userEvent.click(await screen.findByRole('option', { name }));
}

function renderPage() {
  return renderWithProviders(<CreateStaffPage />);
}

describe('CreateStaffPage (component)', () => {
  beforeEach(() => {
    assignableRoles.mockReturnValue({ roles: ROLES, loading: false });
    createStaffMock.mockReset();
    createStaffMock.mockResolvedValue({
      data: { createStaffMember: { id: '019d7096-f400-77f8-9722-af44389012b9' } },
    });
    pushMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    window.localStorage.clear();
  });

  it('renders heading, section legends, and testIds across every field', () => {
    renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: staffMessages.new.title }),
    ).toBeInTheDocument();

    // Section legends (Personal / Contact / Employment).
    expect(screen.getByText(staffMessages.new.sections.personal)).toBeInTheDocument();
    expect(screen.getByText(staffMessages.new.sections.contact)).toBeInTheDocument();
    expect(screen.getByText(staffMessages.new.sections.employment)).toBeInTheDocument();

    // testId coverage — every interactive control the user touches.
    for (const testId of [
      'staff-new-first-name-en',
      'staff-new-first-name-hi',
      'staff-new-last-name-en',
      'staff-new-last-name-hi',
      'staff-new-gender-select',
      'staff-new-role-select',
      'staff-new-date-of-birth-input',
      'staff-new-social-category-select',
      'staff-new-email-input',
      'staff-new-phone-input',
      'staff-new-employee-id-input',
      'staff-new-designation-input',
      'staff-new-department-input',
      'staff-new-employment-type-select',
      'staff-new-date-of-joining-input',
      'staff-new-cancel-btn',
      'staff-new-back-btn',
      'staff-new-submit-btn',
    ]) {
      expect(screen.getByTestId(testId)).toBeInTheDocument();
    }
  });

  it('offers the roles the server allows, default ones in words, and sends the chosen one', async () => {
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await pickRole('Lab volunteer');
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));

    await waitFor(() => expect(createStaffMock).toHaveBeenCalledTimes(1));
    expect(createStaffMock.mock.calls[0][0].variables.input.roleId).toBe('role-own');
  });

  it('says why no role can be chosen when the roles did not load, and loads them again', async () => {
    const refetch = vi.fn();
    assignableRoles.mockReturnValue({ roles: [], loading: false, error: new Error('x'), refetch });
    renderPage();

    expect(screen.getByTestId('staff-new-roles-problem')).toHaveTextContent(
      staffMessages.new.errors.rolesFailed,
    );
    await userEvent.click(screen.getByTestId('staff-new-roles-retry-btn'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('says so when the signed-in member may give no role', () => {
    assignableRoles.mockReturnValue({ roles: [], loading: false });
    renderPage();

    expect(screen.getByTestId('staff-new-roles-problem')).toHaveTextContent(
      staffMessages.new.errors.rolesNone,
    );
    expect(screen.queryByTestId('staff-new-roles-retry-btn')).not.toBeInTheDocument();
  });

  it('shows no problem while the roles load', () => {
    assignableRoles.mockReturnValue({ roles: [], loading: true });
    renderPage();

    expect(screen.queryByTestId('staff-new-roles-problem')).not.toBeInTheDocument();
  });

  it('asks for a role before anything is sent', async () => {
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));

    expect(await screen.findByText(staffMessages.new.errors.roleRequired)).toBeInTheDocument();
    expect(createStaffMock).not.toHaveBeenCalled();
  });

  it('shows a refused role under the role field', async () => {
    createStaffMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'ROLE_NOT_ASSIGNABLE' } }],
      }),
    );
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await pickRole();
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));

    expect(await screen.findByText(staffMessages.new.errors.roleNotAllowed)).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('shows any other refusal above the submit button', async () => {
    createStaffMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'INTERNAL_ERROR' } }],
      }),
    );
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await pickRole();
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));

    expect(await screen.findByText(staffMessages.new.errors.generic)).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
  });

  it('sends a typed employee ID', async () => {
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await userEvent.type(screen.getByTestId('staff-new-employee-id-input'), 'T-101');
    await pickRole();
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));
    await waitFor(() => expect(createStaffMock).toHaveBeenCalledTimes(1));
    expect(createStaffMock.mock.calls[0][0].variables.input.employeeId).toBe('T-101');
  });

  it('shows the translated duplicate message on the employee ID field', async () => {
    createStaffMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'EMPLOYEE_ID_DUPLICATE' } }],
      }),
    );
    renderPage();
    await userEvent.type(screen.getByTestId('staff-new-first-name-en'), 'Kiran');
    await userEvent.type(screen.getByTestId('staff-new-employee-id-input'), 'T-101');
    await pickRole();
    await userEvent.click(screen.getByTestId('staff-new-submit-btn'));
    const message = staffMessages.new.errors.employeeIdDuplicate;
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('shows a taken email on the email field (ROV-358)', async () => {
    createStaffMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'EMAIL_TAKEN' } }],
      }),
    );
    renderPage();
    await userEvent.type(screen.getAllByRole('textbox')[0], 'Kiran');
    const email = screen.getByRole('textbox', { name: /^Email/ });
    await userEvent.type(email, 'kiran@example.com');
    await pickRole();
    const submit = screen
      .getAllByRole('button')
      .find((b) => (b as HTMLButtonElement).type === 'submit');
    if (!submit) throw new Error('submit button missing');
    await userEvent.click(submit);

    expect(await screen.findByText(errorEn.EMAIL_TAKEN)).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  // ── Shared DraftBanner (common.draft.*, not per-namespace keys) ──────
  it('renders the shared DraftBanner when a stored draft exists', () => {
    window.localStorage.setItem(
      'roviq:draft:staff:new',
      JSON.stringify({
        values: { firstName: { en: 'Stored Teacher' } },
        savedAt: Date.now() - 60_000,
      }),
    );
    renderPage();
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^discard$/i })).toBeInTheDocument();
  });

  it('i18n staff bundle no longer carries the per-namespace draft keys', () => {
    const keys = Object.keys(staffMessages.new) as string[];
    expect(keys).not.toContain('draftFound');
    expect(keys).not.toContain('draftRestore');
    expect(keys).not.toContain('draftDiscard');
  });

  // ── Zod schema via dateSchema(errors.dateInvalid) ────────────────────
  it('dateSchema rejects free-form date strings and surfaces the i18n dateInvalid message', async () => {
    const { z } = await import('zod');
    const { dateSchema, emptyStringToUndefined } = await import('@roviq/i18n');
    const message = staffMessages.new.errors.dateInvalid;
    const schema = z.object({
      dateOfBirth: emptyStringToUndefined(dateSchema(message).optional()),
      dateOfJoining: emptyStringToUndefined(dateSchema(message).optional()),
    });

    // Blank string → undefined (optional).
    expect(schema.parse({ dateOfBirth: '', dateOfJoining: '' })).toEqual({
      dateOfBirth: undefined,
      dateOfJoining: undefined,
    });
    // Valid ISO date passes.
    expect(schema.parse({ dateOfBirth: '2020-01-15' })).toEqual({
      dateOfBirth: '2020-01-15',
      dateOfJoining: undefined,
    });
    // Free-form / wrong format → validation failure carrying the i18n key.
    const bad = schema.safeParse({ dateOfBirth: '15/01/2020' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues.some((i) => i.message === message)).toBe(true);
    }
  });

  // ── i18n error-key presence (schema references these) ────────────────
  it('provides firstNameRequired + lastNameRequired + dateInvalid under new.errors', () => {
    const errors = staffMessages.new.errors as Record<string, string>;
    expect(errors.firstNameRequired).toBeTruthy();
    expect(errors.lastNameRequired).toBeTruthy();
    expect(errors.dateInvalid).toBeTruthy();
  });

  // ── Locale-aware navigation ──────────────────────────────────────────
  it('cancel button invokes the locale-aware router', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId('staff-new-cancel-btn'));
    expect(pushMock).toHaveBeenCalled();
  });

  it('back button invokes the locale-aware router', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId('staff-new-back-btn'));
    expect(pushMock).toHaveBeenCalled();
  });
});

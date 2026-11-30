/**
 * ROV-168 — Component test for the admission enquiries page.
 *
 * Mocks the `use-admission` hook module so we exercise the page's own
 * rendering, CASL gate, and table structure without wiring real Apollo or
 * subscriptions. Real GraphQL behaviour is covered by integration + e2e.
 */

import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/admission.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import type { EnquiryNode } from '../../use-admission';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/admission/enquiries',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

vi.mock('nuqs', () => {
  const cache = new WeakMap<object, [Record<string, unknown>, ReturnType<typeof vi.fn>]>();
  return {
    useQueryStates: (parsers: Record<string, unknown>) => {
      let entry = cache.get(parsers);
      if (!entry) {
        const defaults: Record<string, unknown> = { view: 'table' };
        for (const key of Object.keys(parsers)) {
          if (!(key in defaults)) defaults[key] = null;
        }
        entry = [defaults, vi.fn()];
        cache.set(parsers, entry);
      }
      return entry;
    },
    parseAsString: { withDefault: () => ({}) },
    parseAsBoolean: { withDefault: () => ({}) },
    parseAsStringEnum: () => ({ withDefault: () => ({}) }),
  };
});

function makeEnquiry(overrides: Partial<EnquiryNode> = {}): EnquiryNode {
  return {
    id: 'enq-1',
    tenantId: 'tenant-1',
    enquiryNumber: 'ENQ-000001',
    studentName: 'Aarav Sharma',
    dateOfBirth: null,
    gender: null,
    classRequested: 'Class 5',
    academicYearId: null,
    parentName: 'Rohan Sharma',
    parentPhone: '9876543210',
    parentEmail: null,
    parentRelation: null,
    source: 'WALK_IN',
    referredBy: null,
    previousSchool: null,
    previousBoard: null,
    siblingInSchool: false,
    siblingAdmissionNo: null,
    specialNeeds: null,
    notes: null,
    status: 'NEW',
    followUpDate: null,
    lastContactedAt: null,
    assignedTo: null,
    assignee: null,
    convertedToApplicationId: null,
    isDuplicate: null,
    createdAt: new Date('2026-04-15T10:00:00Z').toISOString(),
    updatedAt: new Date('2026-04-15T10:00:00Z').toISOString(),
    ...overrides,
  };
}

const sampleEnquiry = makeEnquiry();

const listed: { enquiries: EnquiryNode[] } = { enquiries: [sampleEnquiry] };
const refetch = vi.fn();
const createEnquiry = vi.hoisted(() => vi.fn());

vi.mock('../../use-admission', () => ({
  useEnquiries: () => ({
    enquiries: listed.enquiries,
    totalCount: 1,
    hasNextPage: false,
    endCursor: null,
    loading: false,
    refetch,
    fetchMore: vi.fn(),
  }),
  useEnquiryCreated: vi.fn(),
  useCreateEnquiry: () => [createEnquiry, { loading: false }],
  useUpdateEnquiry: () => [vi.fn(), { loading: false }],
  useConvertEnquiry: () => [vi.fn(), { loading: false }],
  useAcademicYearsForAdmission: () => ({ data: { academicYears: [] }, loading: false }),
  useStandardsForAdmission: () => ({ data: { standards: [] }, loading: false }),
}));

import { EnquiriesKanban } from '../enquiries-kanban';
import EnquiriesPage from '../page';

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<EnquiriesPage />, {
    messages: { admission: messagesEn },
    abilityRules,
  });
}

describe('EnquiriesPage (component)', () => {
  it('renders the page title and description', () => {
    renderPage();
    expect(screen.getByTestId('enquiries-title')).toHaveTextContent(messagesEn.enquiries.title);
  });

  it('renders the enquiry row with student + parent details', () => {
    renderPage();
    const table = within(screen.getByTestId(testIds.instituteAdmissionEnquiries.table));
    expect(table.getByText('Aarav Sharma')).toBeInTheDocument();
    expect(table.getByText('Rohan Sharma')).toBeInTheDocument();
    expect(table.getByText('+91 9876543210')).toBeInTheDocument();
  });

  it('shows the enquiry number on the row', () => {
    renderPage();
    expect(screen.getByText(/ENQ-000001 ·/)).toBeInTheDocument();
  });

  it('shows the source badge', () => {
    renderPage();
    expect(screen.getByTestId('enquiry-source-enq-1')).toHaveTextContent(
      messagesEn.sources.WALK_IN,
    );
  });

  it('shows the status badge with the localised label', () => {
    renderPage();
    expect(screen.getByTestId('enquiry-status-enq-1')).toHaveTextContent(
      messagesEn.enquiryStatuses.NEW,
    );
  });

  it('shows the enquiry number on the kanban card', async () => {
    renderWithProviders(<EnquiriesKanban enquiries={listed.enquiries} />, {
      messages: { admission: messagesEn },
    });
    expect(await screen.findByTestId('enquiry-card-enq-1')).toHaveTextContent('ENQ-000001 ·');
  });

  it('exposes both view-mode toggles (table + kanban)', () => {
    renderPage();
    expect(screen.getByTestId('enquiries-view-table-btn')).toBeInTheDocument();
    expect(screen.getByTestId('enquiries-view-kanban-btn')).toBeInTheDocument();
  });

  it('opens the new-enquiry slide-over when the button is clicked', async () => {
    renderPage();
    const newBtn = screen.getByTestId('enquiries-new-btn');
    await userEvent.click(newBtn);
    expect(await screen.findByTestId('enquiry-form-title')).toHaveTextContent(
      messagesEn.enquiries.newForm.title,
    );
  });

  it('requires the parent’s relationship before creating an enquiry', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('enquiries-new-btn'));
    await userEvent.type(await screen.findByTestId('enquiry-student-name-input'), 'Diya Patel');
    await userEvent.type(screen.getByTestId('enquiry-class-input'), 'Class 1');
    await userEvent.type(screen.getByTestId('enquiry-parent-name-input'), 'Meera Patel');
    await userEvent.type(screen.getByTestId('enquiry-parent-phone-input'), '9876543210');

    const submit = screen.getByTestId('enquiry-form-submit-btn');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);

    expect(
      await screen.findByText(messagesEn.enquiries.newForm.errors.parentRelationRequired),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('enquiry-relation-select')).toHaveFocus());
    expect(createEnquiry).not.toHaveBeenCalled();
  });

  it('refuses a class name longer than 20 characters with the limit under the field', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('enquiries-new-btn'));
    await userEvent.type(await screen.findByTestId('enquiry-student-name-input'), 'Diya Patel');
    await userEvent.type(screen.getByTestId('enquiry-class-input'), 'Class 5 Science Section A');
    await userEvent.type(screen.getByTestId('enquiry-parent-name-input'), 'Meera Patel');
    await userEvent.type(screen.getByTestId('enquiry-parent-phone-input'), '9876543210');

    expect(screen.getByText(messagesEn.enquiries.newForm.classRequestedLimit)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('enquiry-form-submit-btn'));

    expect(
      await screen.findByText(messagesEn.enquiries.newForm.errors.tooLong.replace('{max}', '20')),
    ).toBeInTheDocument();
    expect(createEnquiry).not.toHaveBeenCalled();
  });

  it('shows a refused save in the form, above the button, and keeps the sheet open', async () => {
    createEnquiry.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'VALIDATION_FAILED' } }],
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId('enquiries-new-btn'));
    await user.type(await screen.findByTestId('enquiry-student-name-input'), 'Diya Patel');
    await user.type(screen.getByTestId('enquiry-class-input'), 'Class 1');
    await user.type(screen.getByTestId('enquiry-parent-name-input'), 'Meera Patel');
    await user.type(screen.getByTestId('enquiry-parent-phone-input'), '9876543210');
    await user.click(screen.getByTestId('enquiry-relation-select'));
    await user.click(await screen.findByRole('option', { name: messagesEn.relationships.MOTHER }));
    await user.click(screen.getByTestId('enquiry-form-submit-btn'));

    const alert = await screen.findByRole('alert', {
      name: (_, el) => el.textContent?.includes(messagesEn.errors.validation) ?? false,
    });
    expect(alert).toHaveTextContent(messagesEn.enquiries.newForm.errors.generic);
    expect(alert).not.toHaveTextContent('raw server text');
    expect(createEnquiry).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('enquiry-form-title')).toBeInTheDocument();
  });

  it('marks the relationship as required and says so once it is left empty', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('enquiries-new-btn'));
    const relation = await screen.findByTestId('enquiry-relation-select');

    expect(relation).toHaveAttribute('aria-required', 'true');
    const label = screen.getByText(messagesEn.enquiries.newForm.fields.parentRelation, {
      selector: 'label',
    });
    expect(within(label).getByText('*')).toHaveAttribute('aria-hidden', 'true');

    await userEvent.type(screen.getByTestId('enquiry-student-name-input'), 'Diya Patel');
    fireEvent.blur(relation);

    expect(
      await screen.findByText(messagesEn.enquiries.newForm.errors.parentRelationRequired),
    ).toBeInTheDocument();
  });

  it('blocks rendering when the user lacks Enquiry:read', () => {
    renderPage([{ action: 'read', subject: 'Institute' }]);
    expect(screen.getByText(messagesEn.accessDenied)).toBeInTheDocument();
    expect(screen.queryByTestId('enquiries-title')).not.toBeInTheDocument();
  });

  it('renders the convert button (disabled when already converted)', () => {
    renderPage();
    const row = screen.getByTestId('enquiry-status-enq-1').closest('tr');
    expect(row).not.toBeNull();
    if (row) {
      const convertBtn = within(row).getByTestId('enquiry-convert-btn-enq-1');
      expect(convertBtn).toBeEnabled();
    }
  });

  const STAFF_USER_ID = '01a2b3c4-d5e6-7f80-9a0b-1c2d3e4f5a6b';

  it('names the assigned staff member with their employee id, never a shortened id (ROV-360)', () => {
    listed.enquiries = [
      {
        ...sampleEnquiry,
        assignedTo: STAFF_USER_ID,
        assignee: {
          userId: STAFF_USER_ID,
          firstName: { en: 'Meena' },
          lastName: { en: 'Rao' },
          employeeId: 'EMP-7',
        },
      },
    ];
    renderPage();

    const cell = screen.getByTestId(testIds.instituteAdmissionEnquiries.assignee('enq-1'));
    expect(cell).toHaveTextContent('Meena Rao');
    expect(cell).toHaveTextContent(messagesEn.enquiries.employeeId.replace('{id}', 'EMP-7'));
    expect(screen.queryByText(STAFF_USER_ID.slice(0, 8))).not.toBeInTheDocument();
    listed.enquiries = [sampleEnquiry];
  });

  it('says "Unknown staff member" when the assignee cannot be read (ROV-360)', () => {
    listed.enquiries = [{ ...sampleEnquiry, assignedTo: STAFF_USER_ID, assignee: null }];
    renderPage();

    expect(
      screen.getByTestId(testIds.instituteAdmissionEnquiries.assignee('enq-1')),
    ).toHaveTextContent(messagesEn.enquiries.unknownAssignee);
    expect(screen.queryByText(STAFF_USER_ID.slice(0, 8))).not.toBeInTheDocument();
    listed.enquiries = [sampleEnquiry];
  });

  describe('card on a phone (ROV-236)', () => {
    const { instituteAdmissionEnquiries } = testIds;
    afterEach(() => {
      listed.enquiries = [sampleEnquiry];
    });

    it('shows one card per enquiry and converts from it', async () => {
      listed.enquiries = [
        makeEnquiry({ followUpDate: '2026-04-20' }),
        makeEnquiry({ id: 'enq-2', studentName: 'Diya Patel', convertedToApplicationId: 'app-1' }),
      ];
      renderPage();
      const card = within(screen.getByTestId(instituteAdmissionEnquiries.card('enq-1')));
      expect(card.getByText('Aarav Sharma')).toBeInTheDocument();
      expect(card.getByText('ENQ-000001')).toBeInTheDocument();
      expect(card.getByText('Class 5')).toBeInTheDocument();
      expect(card.getByText(messagesEn.enquiryStatuses.NEW)).toBeInTheDocument();
      expect(card.getByText('20 Apr 2026')).toBeInTheDocument();
      expect(
        screen.getByTestId(instituteAdmissionEnquiries.cardConvertBtn('enq-2')),
      ).toBeDisabled();

      await userEvent.click(
        screen.getByTestId(instituteAdmissionEnquiries.cardConvertBtn('enq-1')),
      );
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('shows an erased enquiry without names and offers no conversion', () => {
      listed.enquiries = [
        makeEnquiry({
          studentName: '[erased]',
          parentName: '[erased]',
          parentPhone: '0000000000',
          status: 'LOST',
        }),
      ];
      renderPage();
      expect(screen.getAllByText(messagesEn.enquiries.erased)).toHaveLength(2);
      expect(screen.queryByText(/\[erased\]|0000000000/)).not.toBeInTheDocument();
      expect(
        screen.getByTestId(instituteAdmissionEnquiries.cardConvertBtn('enq-1')),
      ).toBeDisabled();
      expect(screen.getByTestId('enquiry-convert-btn-enq-1')).toBeDisabled();
    });

    it('offers no conversion in the card without the ability', () => {
      renderPage([{ action: 'read', subject: 'Enquiry' }]);
      expect(screen.getByTestId(instituteAdmissionEnquiries.card('enq-1'))).toBeInTheDocument();
      expect(
        screen.queryByTestId(instituteAdmissionEnquiries.cardConvertBtn('enq-1')),
      ).not.toBeInTheDocument();
    });
  });
});

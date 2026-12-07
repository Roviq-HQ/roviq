import '@testing-library/jest-dom/vitest';
import type { MockLink } from '@apollo/client/testing';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en/resellerInstitutes.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import { ResellerInstituteAcademicTreeDocument } from '../academic-tab.generated';
import { ResellerInstituteAuditDocument } from '../audit-tab.generated';

const ID = '01a23031-0000-7000-a000-000000000001';

const detail = vi.hoisted(() => ({ institute: {} as Record<string, unknown> }));
vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return {
    ...actual,
    useParams: () => ({ id: '01a23031-0000-7000-a000-000000000001' }),
    useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  };
});
vi.mock('../../use-reseller-institutes', () => ({
  useResellerInstitute: () => ({
    data: { resellerGetInstitute: detail.institute },
    loading: false,
    refetch: vi.fn(),
  }),
  useResellerSuspendInstitute: () => [vi.fn()],
  useResellerReactivateInstitute: () => [vi.fn()],
}));

import ResellerInstituteDetailPage from '../page';

const ids = testIds.resellerInstituteDetail;
const texts = en.detail;

const INSTITUTE = {
  id: ID,
  name: { en: 'Saraswati Vidya Mandir' },
  code: 'SVM-1',
  type: 'SCHOOL',
  structureFramework: 'NEP',
  status: 'ACTIVE',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  firstAdmin: null,
  contact: null,
  address: null,
  identifiers: [],
  affiliations: [],
};

const ALL = [
  { action: 'read' as const, subject: 'Institute' as const },
  { action: 'read' as const, subject: 'Standard' as const },
  { action: 'read' as const, subject: 'AuditLog' as const },
];

function open(
  tab: string,
  options: {
    institute?: Record<string, unknown>;
    mocks?: MockLink.MockedResponse[];
    rules?: typeof ALL;
  } = {},
) {
  detail.institute = { ...INSTITUTE, ...options.institute };
  return renderWithProviders(
    <NuqsTestingAdapter searchParams={`?tab=${tab}`}>
      <ResellerInstituteDetailPage />
    </NuqsTestingAdapter>,
    { apolloMocks: options.mocks ?? [], abilityRules: options.rules ?? ALL },
  );
}

const treeRequest = {
  query: ResellerInstituteAcademicTreeDocument,
  variables: { instituteId: ID },
};
const treeResult = (standards: unknown[]) => ({
  data: {
    resellerInstituteAcademicTree: {
      __typename: 'AcademicTreeModel' as const,
      instituteId: ID,
      academicYearId: 'year',
      academicYearLabel: '2026-27',
      standards,
    },
  },
});
const standard = (id: string, name: string, department: string | null) => ({
  __typename: 'AcademicTreeStandardNode',
  id,
  name: { en: name },
  department,
  sections: [{ __typename: 'AcademicTreeSectionNode', id: `${id}-a`, name: { en: 'Section A' } }],
  subjects: [
    { __typename: 'AcademicTreeSubjectNode', id: `${id}-m`, name: 'Maths', boardCode: '041' },
    { __typename: 'AcademicTreeSubjectNode', id: `${id}-d`, name: 'Drawing', boardCode: null },
  ],
});

describe('academic structure of a reseller’s institute (ROV-192)', () => {
  it('lists the standards by department and opens one to its sections and subjects', async () => {
    open('academic', {
      mocks: [
        {
          request: treeRequest,
          result: treeResult([
            standard('s1', 'Class 1', 'PRIMARY'),
            standard('s9', 'Class 9', 'SECONDARY'),
          ]),
        },
      ],
    });

    const node = await screen.findByTestId(ids.academicStandard('s1'));
    expect(screen.getByText(texts.academicTab.departments.PRIMARY)).toBeInTheDocument();
    expect(screen.getByText(texts.academicTab.departments.SECONDARY)).toBeInTheDocument();
    expect(node).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Section A')).not.toBeInTheDocument();

    await userEvent.click(node);

    expect(node).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Section A')).toBeInTheDocument();
    expect(screen.getByText('Maths (041)')).toBeInTheDocument();
    expect(screen.getByText('Drawing')).toBeInTheDocument();
  });

  it('names the year, and shows a department the institute typed itself as it is', async () => {
    open('academic', {
      mocks: [
        {
          request: treeRequest,
          result: treeResult([
            standard('s1', 'Class 1', 'PRIMARY'),
            standard('s11', 'Class 11', 'Science'),
          ]),
        },
      ],
    });

    expect(await screen.findByTestId(ids.academicYear)).toHaveTextContent('Academic year 2026-27');
    expect(screen.getByRole('heading', { name: 'Science' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: texts.academicTab.departments.PRIMARY }),
    ).toBeInTheDocument();
  });

  it('says when nothing has been set up', async () => {
    open('academic', { mocks: [{ request: treeRequest, result: treeResult([]) }] });

    expect(await screen.findByTestId(ids.academicEmpty)).toHaveTextContent(texts.academicTab.empty);
  });

  it('says when it did not load, and loads it again', async () => {
    open('academic', {
      mocks: [
        { request: treeRequest, error: new Error('offline') },
        { request: treeRequest, result: treeResult([standard('s1', 'Class 1', 'PRIMARY')]) },
      ],
    });

    expect(await screen.findByTestId(ids.tabProblem)).toHaveTextContent(
      texts.academicTab.loadFailed,
    );
    await userEvent.click(screen.getByTestId(ids.tabRetryBtn));
    expect(await screen.findByTestId(ids.academicStandard('s1'))).toBeInTheDocument();
  });
});

describe('compliance data of a reseller’s institute (ROV-192)', () => {
  it('shows the institute’s codes by portal, and what is not recorded', () => {
    open('compliance', {
      institute: {
        identifiers: [
          { id: '1', type: 'UDISE_PLUS', value: '06123456789' },
          { id: '2', type: 'SHALA_DARPAN_ID', value: 'SD-77' },
          { id: '3', type: 'SOCIETY_REGISTRATION', value: 'SOC-9' },
        ],
        affiliations: [
          {
            id: 'a1',
            board: 'CBSE',
            affiliationStatus: 'REGULAR',
            affiliationNumber: '530123',
            grantedLevel: 'Secondary',
            validTo: '2030-03-31',
          },
          {
            id: 'a2',
            board: 'RBSE',
            affiliationStatus: 'PROVISIONAL',
            affiliationNumber: 'R-1',
            grantedLevel: null,
            validTo: null,
          },
        ],
      },
    });

    const group = (key: string) => within(screen.getByTestId(ids.complianceGroup(key)));
    expect(group('udise').getByText('06123456789')).toBeInTheDocument();
    expect(group('shala-darpan').getByText('SD-77')).toBeInTheDocument();
    expect(group('other').getByText('SOC-9')).toBeInTheDocument();
    expect(group('cbse').getByText('530123')).toBeInTheDocument();
    expect(group('cbse').getByText('Regular')).toBeInTheDocument();
    expect(group('cbse').getByText('31/03/2030')).toBeInTheDocument();
    expect(group('cbse').getByText(texts.complianceTab.notRecorded)).toBeInTheDocument();
    expect(group('board-a2').getByText('R-1')).toBeInTheDocument();
  });

  it('says when the institute has recorded nothing', () => {
    open('compliance');

    expect(screen.getByTestId(ids.complianceEmpty)).toHaveTextContent(texts.complianceTab.empty);
  });
});

const auditRequest = (after?: string) => ({
  query: ResellerInstituteAuditDocument,
  variables: { instituteId: ID, first: 20, ...(after && { after }) },
});
const auditResult = (id: string, action: string, endCursor: string | null) => ({
  data: {
    resellerAuditLogs: {
      __typename: 'AuditLogConnection' as const,
      totalCount: 2,
      pageInfo: { __typename: 'PageInfo' as const, hasNextPage: endCursor !== null, endCursor },
      edges: [
        {
          __typename: 'AuditLogEdge' as const,
          cursor: id,
          node: {
            __typename: 'AuditLog' as const,
            id,
            action,
            actionType: 'UPDATE',
            entityType: 'Student',
            createdAt: '2026-12-01T10:00:00.000Z',
            actorName: 'clerk1',
          },
        },
      ],
    },
  },
});

describe('audit log of a reseller’s institute (ROV-192)', () => {
  it('asks for this institute’s entries only', async () => {
    open('audit', {
      mocks: [{ request: auditRequest(), result: auditResult('e1', 'updateStudent', null) }],
    });

    expect(await screen.findByText('updateStudent')).toBeInTheDocument();
    expect(screen.getByText('clerk1')).toBeInTheDocument();
  });

  it('says when it did not load, and loads it again', async () => {
    open('audit', {
      mocks: [
        { request: auditRequest(), error: new Error('offline') },
        { request: auditRequest(), result: auditResult('e1', 'updateStudent', null) },
      ],
    });

    expect(await screen.findByTestId(ids.tabProblem)).toHaveTextContent(texts.auditTab.loadFailed);
    await userEvent.click(screen.getByTestId(ids.tabRetryBtn));
    expect(await screen.findByText('updateStudent')).toBeInTheDocument();
  });

  it('asks for neither the old and new values nor the typed input', () => {
    const asked = JSON.stringify(ResellerInstituteAuditDocument);
    expect(asked).not.toContain('"changes"');
    expect(asked).not.toContain('"metadata"');
  });
});

describe('a viewer without a tab’s right (ROV-192)', () => {
  const rules = ALL.slice(0, 1);

  it.each(['academic', 'audit'])(
    'neither sees the %s tab nor opens it by its link',
    async (tab) => {
      open(tab, { rules });

      expect(screen.queryByTestId(ids.tab(tab))).not.toBeInTheDocument();
      expect(screen.getByTestId(ids.tab('compliance'))).toBeInTheDocument();
      await waitFor(() => expect(screen.getByText(texts.identity)).toBeVisible());
    },
  );
});

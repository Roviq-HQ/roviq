/**
 * ROV-370: an institute admin writes certificate templates (wording, own fields, approval chain);
 * a certificate from a template with a chain is approved step by step by the named roles before
 * it is issued. Another institute's template, role or certificate answers like no row.
 */
import { randomUUID } from 'node:crypto';
import {
  AcademicStatus,
  AdmissionType,
  CertificateStatus,
  DEFAULT_ROLE_ABILITIES,
  ErrorCode,
  GuardianRelationship,
  SocialCategory,
} from '@roviq/common-types';
import {
  academicYears,
  certificateTemplates,
  createDefaultCertificateTemplates,
  DEFAULT_CERTIFICATE_TEMPLATES,
  type DrizzleDB,
  guardianProfiles,
  issuedCertificates,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests';
import { AppModule } from '../../../app/app.module';

const ORIGIN = 'test:certificate-template';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const TEMPLATE_FIELDS = /* GraphQL */ `
  id
  type
  name
  isActive
  templateContent
  fields { key label required }
  approvalChain { roleId roleName }
  version
`;
const CREATE = /* GraphQL */ `
  mutation Create($input: CreateCertificateTemplateInput!) {
    createCertificateTemplate(input: $input) { ${TEMPLATE_FIELDS} }
  }
`;
const UPDATE = /* GraphQL */ `
  mutation Update($input: UpdateCertificateTemplateInput!) {
    updateCertificateTemplate(input: $input) { ${TEMPLATE_FIELDS} }
  }
`;
const DEACTIVATE = /* GraphQL */ `
  mutation Deactivate($input: CertificateTemplateVersionInput!) {
    deactivateCertificateTemplate(input: $input) { id isActive version }
  }
`;
const ACTIVATE = /* GraphQL */ `
  mutation Activate($input: CertificateTemplateVersionInput!) {
    activateCertificateTemplate(input: $input) { id isActive version }
  }
`;
const GET = /* GraphQL */ `
  query Get($id: ID!) {
    certificateTemplate(id: $id) { ${TEMPLATE_FIELDS} }
  }
`;
const LIST = /* GraphQL */ `
  query List($filter: ListCertificateTemplatesFilterInput) {
    listCertificateTemplates(filter: $filter) { id isActive }
  }
`;
const CERTIFICATE_FIELDS = /* GraphQL */ `
  id
  status
  certificateData
  awaitingCaller
  approvals { roleId roleName decision reason }
`;
const REQUEST = /* GraphQL */ `
  mutation Request($input: RequestCertificateInput!) {
    requestCertificate(input: $input) { ${CERTIFICATE_FIELDS} }
  }
`;
const APPROVE = /* GraphQL */ `
  mutation Approve($id: ID!) {
    approveCertificate(id: $id) { ${CERTIFICATE_FIELDS} }
  }
`;
const REJECT = /* GraphQL */ `
  mutation Reject($input: RejectCertificateInput!) {
    rejectCertificate(input: $input) { ${CERTIFICATE_FIELDS} }
  }
`;
const ISSUE = /* GraphQL */ `
  mutation Issue($id: ID!) {
    issueCertificate(id: $id) { id status }
  }
`;
const PREVIEW = /* GraphQL */ `
  query Preview($input: PreviewCertificateInput!) {
    previewCertificate(input: $input)
  }
`;

interface Member {
  token: string;
  roleId: string;
}

interface Fixture {
  inst: TestInstitute;
  admin: string;
  principal: Member;
  /** A role of the institute without approve/reject Certificate. */
  plainRoleId: string;
  studentId: string;
  templateId: string;
}

describe('certificate templates and approvals (ROV-370)', () => {
  let result: IntegrationAppResult;
  let a: Fixture;
  let b: Fixture;
  let teacherToken: string;
  /** Rows the other institute creates during the spec. */
  const foreignCreated: string[] = [];

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [
      b.inst,
      b.templateId,
      b.principal.roleId,
      b.plainRoleId,
      b.studentId,
      foreignCreated,
    ],
    callerTokens: () => [a.admin, a.principal.token, teacherToken],
    specFile: __filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  const call = async <T>(token: string, query: string, variables: Record<string, unknown>) => {
    const res = await request<T>({ query, variables, token });
    expect(res.errors).toBeUndefined();
    return res.data as T;
  };

  const errorCode = async (token: string, query: string, variables: Record<string, unknown>) => {
    const res = await request({ query, variables, token });
    expect(res.data).toBeNull();
    return res.errors?.[0]?.extensions?.code;
  };

  const templateRows = (tenantId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: certificateTemplates.id,
          name: certificateTemplates.name,
          templateContent: certificateTemplates.templateContent,
          fieldsSchema: certificateTemplates.fieldsSchema,
          approvalChain: certificateTemplates.approvalChain,
          isActive: certificateTemplates.isActive,
          version: certificateTemplates.version,
        })
        .from(certificateTemplates)
        .where(eq(certificateTemplates.tenantId, tenantId))
        .orderBy(asc(certificateTemplates.id)),
    );

  const certificateRows = (tenantId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: issuedCertificates.id,
          status: issuedCertificates.status,
          approvals: issuedCertificates.approvals,
          certificateData: issuedCertificates.certificateData,
          version: issuedCertificates.version,
        })
        .from(issuedCertificates)
        .where(eq(issuedCertificates.tenantId, tenantId))
        .orderBy(asc(issuedCertificates.id)),
    );

  const content = (overrides: Record<string, unknown> = {}) => ({
    name: { en: 'Sports participation', hi: 'स्पोर्ट्स सर्टिफिकेट' },
    templateContent:
      'Certified that {{studentName}} of class {{class}} took part in {{eventName}}.\n\n{{purpose}}',
    fields: [{ key: 'eventName', label: { en: 'Event' }, required: true }],
    approvalChain: [],
    ...overrides,
  });

  const setUp = async (): Promise<Fixture> => {
    const inst = await createTestInstitute(result.db);
    const admin = createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });
    return asAdmin(async (tx) => {
      const tenantId = inst.tenantId;
      const [principalRole, plainRole] = await tx
        .insert(roles)
        .values([
          {
            tenantId,
            scope: 'institute',
            name: { en: `principal ${randomUUID().slice(0, 8)}` },
            abilities: DEFAULT_ROLE_ABILITIES.principal,
            ...BY,
          },
          {
            tenantId,
            scope: 'institute',
            name: { en: `librarian ${randomUUID().slice(0, 8)}` },
            abilities: DEFAULT_ROLE_ABILITIES.librarian,
            ...BY,
          },
        ])
        .returning({ id: roles.id });

      const addPerson = async (roleId: string, first: string, last: string) => {
        const suffix = randomUUID().slice(0, 8);
        const [user] = await tx
          .insert(users)
          .values({
            email: `cert_tpl_${suffix}@test.local`,
            username: `cert_tpl_${suffix}`,
            passwordHash: 'not-a-real-hash',
            ...BY,
          })
          .returning({ id: users.id });
        const name = { firstName: { en: first }, lastName: { en: last } };
        await tx.insert(userProfiles).values({ userId: user.id, ...name, ...BY });
        await tx
          .insert(tenantUserProfiles)
          .values({ tenantId, userId: user.id, ...name, dateOfBirth: '2015-04-02', ...BY });
        const [membership] = await tx
          .insert(memberships)
          .values({ userId: user.id, roleId, tenantId, abilities: [], ...BY })
          .returning({ id: memberships.id });
        return { userId: user.id, membershipId: membership.id };
      };

      const principalPerson = await addPerson(principalRole.id, 'Pooja', 'Rao');
      const studentPerson = await addPerson(plainRole.id, 'Asha', 'Verma');
      const fatherPerson = await addPerson(plainRole.id, 'Ramesh', 'Verma');

      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: true,
          status: 'ACTIVE',
          ...BY,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 5' },
          numericOrder: 5,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const [section] = await tx
        .insert(sections)
        .values({
          tenantId,
          standardId: standard.id,
          academicYearId: year.id,
          name: { en: 'A' },
          displayLabel: 'Class 5-A',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      const [student] = await tx
        .insert(studentProfiles)
        .values({
          tenantId,
          userId: studentPerson.userId,
          membershipId: studentPerson.membershipId,
          admissionNumber: `TPL-ADM-${randomUUID().slice(0, 8)}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      await tx.insert(studentAcademics).values({
        tenantId,
        studentProfileId: student.id,
        academicYearId: year.id,
        standardId: standard.id,
        sectionId: section.id,
        ...BY,
      });
      const [guardian] = await tx
        .insert(guardianProfiles)
        .values({
          tenantId,
          userId: fatherPerson.userId,
          membershipId: fatherPerson.membershipId,
          ...BY,
        })
        .returning({ id: guardianProfiles.id });
      await tx.insert(studentGuardianLinks).values({
        tenantId,
        studentProfileId: student.id,
        guardianProfileId: guardian.id,
        relationship: GuardianRelationship.FATHER,
        isPrimaryContact: true,
        ...BY,
      });

      const [template] = await tx
        .insert(certificateTemplates)
        .values({
          tenantId,
          type: 'SPORTS_CERTIFICATE',
          name: { en: 'Sports' },
          templateContent: 'Certified that {{studentName}} took part in {{eventName}}.',
          fieldsSchema: { fields: [{ key: 'eventName', label: { en: 'Event' }, required: true }] },
          approvalChain: [{ roleId: principalRole.id }],
          ...BY,
        })
        .returning({ id: certificateTemplates.id });

      return {
        inst,
        admin,
        principal: {
          roleId: principalRole.id,
          token: createInstituteToken({
            sub: principalPerson.userId,
            tenantId,
            membershipId: principalPerson.membershipId,
            roleId: principalRole.id,
          }),
        },
        plainRoleId: plainRole.id,
        studentId: student.id,
        templateId: template.id,
      };
    });
  };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await setUp();
    b = await setUp();
    const teacher = await createTestTeacher(result.db, a.inst.tenantId);
    teacherToken = createInstituteToken({
      sub: teacher.userId,
      tenantId: a.inst.tenantId,
      membershipId: teacher.membershipId,
      roleId: teacher.roleId,
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  describe('default templates', () => {
    it('creates one template of every type but transfer and custom, once', async () => {
      const inst = await createTestInstitute(result.db);
      const made = await asAdmin((tx) =>
        createDefaultCertificateTemplates(tx, inst.tenantId, SYSTEM_USER_ID),
      );
      const again = await asAdmin((tx) =>
        createDefaultCertificateTemplates(tx, inst.tenantId, SYSTEM_USER_ID),
      );
      const rows = await asAdmin((tx) =>
        tx
          .select({ type: certificateTemplates.type })
          .from(certificateTemplates)
          .where(eq(certificateTemplates.tenantId, inst.tenantId)),
      );

      expect(made).toBe(12);
      expect(again).toBe(0);
      const types = rows.map((row) => row.type).sort();
      expect(types).toEqual(DEFAULT_CERTIFICATE_TEMPLATES.map((t) => t.type).sort());
      expect(types).not.toContain('TRANSFER_CERTIFICATE');
      expect(types).not.toContain('CUSTOM');
    });

    it('every default template is accepted by the editor rules', async () => {
      for (const template of DEFAULT_CERTIFICATE_TEMPLATES) {
        const data = await call<{ createCertificateTemplate: { id: string } }>(a.admin, CREATE, {
          input: {
            type: template.type,
            name: template.name,
            templateContent: template.content,
            fields: template.fields,
            approvalChain: [],
          },
        });
        expect(data.createCertificateTemplate.id).toBeTruthy();
      }
    });
  });

  describe('writing a template', () => {
    it('creates a template with its fields and approval chain, as stored', async () => {
      const data = await call<{
        createCertificateTemplate: { id: string; approvalChain: unknown; fields: unknown };
      }>(a.admin, CREATE, {
        input: {
          type: 'SPORTS_CERTIFICATE',
          ...content({ approvalChain: [{ roleId: a.principal.roleId }] }),
        },
      });

      const created = data.createCertificateTemplate;
      expect(created.approvalChain).toEqual([
        {
          roleId: a.principal.roleId,
          roleName: expect.objectContaining({ en: expect.any(String) }),
        },
      ]);
      const [row] = (await templateRows(a.inst.tenantId)).filter((r) => r.id === created.id);
      expect(row).toMatchObject({
        name: { en: 'Sports participation', hi: 'स्पोर्ट्स सर्टिफिकेट' },
        fieldsSchema: { fields: [{ key: 'eventName', label: { en: 'Event' }, required: true }] },
        approvalChain: [{ roleId: a.principal.roleId }],
        isActive: true,
        version: 1,
      });
    });

    it('updates a template at the version read, and refuses a stale version', async () => {
      const { createCertificateTemplate: created } = await call<{
        createCertificateTemplate: { id: string; version: number };
      }>(a.admin, CREATE, { input: { type: 'MERIT_CERTIFICATE', ...content() } });

      const { updateCertificateTemplate: updated } = await call<{
        updateCertificateTemplate: { version: number; templateContent: string };
      }>(a.admin, UPDATE, {
        input: {
          id: created.id,
          version: created.version,
          ...content({ templateContent: '{{studentName}} won {{eventName}}.' }),
        },
      });
      expect(updated).toMatchObject({
        version: 2,
        templateContent: '{{studentName}} won {{eventName}}.',
      });

      const before = await templateRows(a.inst.tenantId);
      expect(
        await errorCode(a.admin, UPDATE, {
          input: { id: created.id, version: 1, ...content() },
        }),
      ).toBe(ErrorCode.CONCURRENT_MODIFICATION);
      expect(await templateRows(a.inst.tenantId)).toEqual(before);
    });

    it.each([
      [
        'a placeholder that is no field',
        content({ templateContent: '{{studentName}} and {{secretValue}}' }),
        ErrorCode.CERTIFICATE_TEMPLATE_UNKNOWN_PLACEHOLDER,
      ],
      [
        'a field named like a Roviq field',
        content({ fields: [{ key: 'studentName', label: { en: 'Name' }, required: true }] }),
        ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID,
      ],
      [
        'a field key twice',
        content({
          fields: [
            { key: 'eventName', label: { en: 'Event' }, required: true },
            { key: 'eventName', label: { en: 'Event again' }, required: false },
          ],
        }),
        ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID,
      ],
      ['no English name', content({ name: { hi: 'केवल हिंदी' } }), ErrorCode.VALIDATION_FAILED],
      [
        'a role that may not approve certificates',
        () => content({ approvalChain: [{ roleId: a.plainRoleId }] }),
        ErrorCode.CERTIFICATE_APPROVER_ROLE_CANNOT_APPROVE,
      ],
      [
        'the same role twice',
        () =>
          content({
            approvalChain: [{ roleId: a.principal.roleId }, { roleId: a.principal.roleId }],
          }),
        ErrorCode.VALIDATION_FAILED,
      ],
    ] as const)('refuses %s and stores nothing', async (_case, input, code) => {
      const before = await templateRows(a.inst.tenantId);
      const resolved = typeof input === 'function' ? input() : input;
      expect(
        await errorCode(a.admin, CREATE, { input: { type: 'SPORTS_CERTIFICATE', ...resolved } }),
      ).toBe(code);
      expect(await templateRows(a.inst.tenantId)).toEqual(before);
    });

    it('a role without the CertificateTemplate ability may not write templates', async () => {
      const before = await templateRows(a.inst.tenantId);
      for (const token of [a.principal.token, teacherToken]) {
        expect(
          await errorCode(token, CREATE, { input: { type: 'SPORTS_CERTIFICATE', ...content() } }),
        ).toBe('FORBIDDEN');
        expect(
          await errorCode(token, UPDATE, {
            input: { id: a.templateId, version: 1, ...content() },
          }),
        ).toBe('FORBIDDEN');
        expect(
          await errorCode(token, DEACTIVATE, { input: { id: a.templateId, version: 1 } }),
        ).toBe('FORBIDDEN');
      }
      expect(await templateRows(a.inst.tenantId)).toEqual(before);
    });

    it('deactivates and activates a template; a deactivated one is listed only on request', async () => {
      const { createCertificateTemplate: created } = await call<{
        createCertificateTemplate: { id: string; version: number };
      }>(a.admin, CREATE, { input: { type: 'CONDUCT_CERTIFICATE', ...content() } });

      const off = await call<{
        deactivateCertificateTemplate: { isActive: boolean; version: number };
      }>(a.admin, DEACTIVATE, { input: { id: created.id, version: created.version } });
      expect(off.deactivateCertificateTemplate.isActive).toBe(false);

      const active = await call<{ listCertificateTemplates: { id: string }[] }>(a.admin, LIST, {});
      const all = await call<{ listCertificateTemplates: { id: string }[] }>(a.admin, LIST, {
        filter: { includeInactive: true },
      });
      expect(active.listCertificateTemplates.map((t) => t.id)).not.toContain(created.id);
      expect(all.listCertificateTemplates.map((t) => t.id)).toContain(created.id);

      const on = await call<{ activateCertificateTemplate: { isActive: boolean } }>(
        a.admin,
        ACTIVATE,
        {
          input: { id: created.id, version: off.deactivateCertificateTemplate.version },
        },
      );
      expect(on.activateCertificateTemplate.isActive).toBe(true);
    });
  });

  describe("another institute's ids", () => {
    it('reads only its own template', async () => {
      const own = await call<{ certificateTemplate: { id: string } }>(a.admin, GET, {
        id: a.templateId,
      });
      expect(own.certificateTemplate.id).toBe(a.templateId);
      expect(await errorCode(a.admin, GET, { id: b.templateId })).toBe(
        ErrorCode.CERTIFICATE_TEMPLATE_NOT_FOUND,
      );
    });

    it.each([
      ['updateCertificateTemplate', UPDATE, () => ({ id: b.templateId, version: 1, ...content() })],
      ['deactivateCertificateTemplate', DEACTIVATE, () => ({ id: b.templateId, version: 1 })],
      ['activateCertificateTemplate', ACTIVATE, () => ({ id: b.templateId, version: 1 })],
    ] as const)('%s refuses its template and changes nothing', async (_op, source, input) => {
      const before = await templateRows(b.inst.tenantId);
      expect(await errorCode(a.admin, source, { input: input() })).toBe(
        ErrorCode.CERTIFICATE_TEMPLATE_NOT_FOUND,
      );
      expect(await templateRows(b.inst.tenantId)).toEqual(before);
    });

    it.each([
      ['createCertificateTemplate', CREATE, () => ({ type: 'SPORTS_CERTIFICATE', ...content() })],
      ['updateCertificateTemplate', UPDATE, () => ({ id: a.templateId, version: 1, ...content() })],
    ] as const)('%s refuses an approval step of its role and stores nothing', async (_op, source, input) => {
      const before = await templateRows(a.inst.tenantId);
      expect(
        await errorCode(a.admin, source, {
          input: { ...input(), approvalChain: [{ roleId: b.principal.roleId }] },
        }),
      ).toBe(ErrorCode.CERTIFICATE_APPROVER_ROLE_NOT_FOUND);
      expect(await templateRows(a.inst.tenantId)).toEqual(before);
    });

    it('approveCertificate and rejectCertificate refuse its certificate and change nothing', async () => {
      const { requestCertificate } = await call<{ requestCertificate: { id: string } }>(
        b.admin,
        REQUEST,
        {
          input: {
            templateId: b.templateId,
            studentProfileId: b.studentId,
            purpose: 'District meet',
            fieldValues: [{ key: 'eventName', value: 'Athletics' }],
          },
        },
      );
      foreignCreated.push(requestCertificate.id);
      const before = await certificateRows(b.inst.tenantId);
      expect(await errorCode(a.principal.token, APPROVE, { id: requestCertificate.id })).toBe(
        ErrorCode.CERTIFICATE_NOT_FOUND,
      );
      expect(
        await errorCode(a.principal.token, REJECT, {
          input: { id: requestCertificate.id, reason: 'Not ours' },
        }),
      ).toBe(ErrorCode.CERTIFICATE_NOT_FOUND);
      expect(await certificateRows(b.inst.tenantId)).toEqual(before);
    });
  });

  describe('requesting and approving a certificate', () => {
    const requestOwn = (fieldValues: Array<{ key: string; value: string }>) =>
      request<{
        requestCertificate: { id: string; status: string; certificateData: Record<string, string> };
      }>({
        query: REQUEST,
        variables: {
          input: {
            templateId: a.templateId,
            studentProfileId: a.studentId,
            purpose: 'District meet',
            fieldValues,
          },
        },
        token: a.admin,
      });

    it('freezes Roviq facts and typed values, and starts the approval chain', async () => {
      const res = await requestOwn([{ key: 'eventName', value: '  Athletics  ' }]);
      expect(res.errors).toBeUndefined();
      const certificate = res.data?.requestCertificate;
      expect(certificate).toMatchObject({
        status: CertificateStatus.PENDING_APPROVAL,
        certificateData: expect.objectContaining({
          studentName: 'Asha Verma',
          fatherName: 'Ramesh Verma',
          dateOfBirth: '02/04/2015',
          dateOfBirthInWords: 'Two April Two Thousand Fifteen',
          admissionDate: '01/04/2026',
          class: 'Class 5',
          section: 'A',
          academicYear: '2026-27',
          eventName: 'Athletics',
          purpose: 'District meet',
        }),
      });
      const [row] = (await certificateRows(a.inst.tenantId)).filter(
        (r) => r.id === certificate?.id,
      );
      expect(row.approvals).toEqual([
        {
          roleId: a.principal.roleId,
          decision: null,
          decidedBy: null,
          decidedAt: null,
          reason: null,
        },
      ]);
    });

    it.each([
      [
        'an empty required field',
        [{ key: 'eventName', value: '  ' }],
        ErrorCode.CERTIFICATE_FIELD_REQUIRED,
      ],
      ['no value for a required field', [], ErrorCode.CERTIFICATE_FIELD_REQUIRED],
      [
        'a field the template has not',
        [{ key: 'otherThing', value: 'x' }],
        ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID,
      ],
    ] as const)('refuses %s and stores nothing', async (_case, values, code) => {
      const before = await certificateRows(a.inst.tenantId);
      const res = await requestOwn([...values]);
      expect(res.errors?.[0]?.extensions?.code).toBe(code);
      expect(await certificateRows(a.inst.tenantId)).toEqual(before);
    });

    it('a certificate waiting for approval is not issued', async () => {
      const res = await requestOwn([{ key: 'eventName', value: 'Chess' }]);
      const id = res.data?.requestCertificate.id;
      expect(await errorCode(a.admin, ISSUE, { id })).toBe(ErrorCode.INVALID_STATE_TRANSITION);
      const [row] = (await certificateRows(a.inst.tenantId)).filter((r) => r.id === id);
      expect(row.status).toBe(CertificateStatus.PENDING_APPROVAL);
    });

    it('only the role of the open step approves; then it may be issued', async () => {
      const res = await requestOwn([{ key: 'eventName', value: 'Kho-kho' }]);
      const id = res.data?.requestCertificate.id as string;

      // The admin may approve certificates, but the step names the principal's role.
      expect(await errorCode(a.admin, APPROVE, { id })).toBe(
        ErrorCode.CERTIFICATE_APPROVAL_NOT_YOURS,
      );
      expect(await errorCode(teacherToken, APPROVE, { id })).toBe('FORBIDDEN');

      const approved = await call<{
        approveCertificate: { status: string; approvals: Array<{ decision: string }> };
      }>(a.principal.token, APPROVE, { id });
      expect(approved.approveCertificate.status).toBe(CertificateStatus.APPROVED);
      expect(approved.approveCertificate.approvals[0].decision).toBe('APPROVED');

      expect(await errorCode(a.principal.token, APPROVE, { id })).toBe(
        ErrorCode.INVALID_STATE_TRANSITION,
      );
    });

    it('a rejection cancels the certificate with the reason, and it is not issued', async () => {
      const res = await requestOwn([{ key: 'eventName', value: 'Kabaddi' }]);
      const id = res.data?.requestCertificate.id as string;
      const emit = vi.spyOn(EventBusService.prototype, 'emit');

      const rejected = await call<{
        rejectCertificate: {
          status: string;
          approvals: Array<{ decision: string; reason: string }>;
        };
      }>(a.principal.token, REJECT, { input: { id, reason: 'Event not held this year' } });

      expect(rejected.rejectCertificate.status).toBe(CertificateStatus.CANCELLED);
      expect(rejected.rejectCertificate.approvals[0]).toMatchObject({
        decision: 'REJECTED',
        reason: 'Event not held this year',
      });
      expect(await errorCode(a.admin, ISSUE, { id })).toBe(ErrorCode.INVALID_STATE_TRANSITION);
      expect(emit).not.toHaveBeenCalled();
      emit.mockRestore();
    });

    it('awaitingCaller tells the principal, not the admin, that the step is theirs', async () => {
      const res = await requestOwn([{ key: 'eventName', value: 'Football' }]);
      const id = res.data?.requestCertificate.id as string;
      const GET_CERT = /* GraphQL */ `
        query Cert($id: ID!) { getCertificate(id: $id) { awaitingCaller } }
      `;
      const forPrincipal = await call<{ getCertificate: { awaitingCaller: boolean } }>(
        a.principal.token,
        GET_CERT,
        { id },
      );
      const forAdmin = await call<{ getCertificate: { awaitingCaller: boolean } }>(
        a.admin,
        GET_CERT,
        { id },
      );
      expect(forPrincipal.getCertificate.awaitingCaller).toBe(true);
      expect(forAdmin.getCertificate.awaitingCaller).toBe(false);
    });
  });

  describe('preview', () => {
    it('escapes what a requester typed', async () => {
      const data = await call<{ previewCertificate: string }>(a.admin, PREVIEW, {
        input: {
          templateId: a.templateId,
          studentProfileId: a.studentId,
          fieldValues: [{ key: 'eventName', value: '<img src=x onerror=alert(1)>' }],
        },
      });
      expect(data.previewCertificate).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(data.previewCertificate).not.toContain('<img');
    });
  });
});

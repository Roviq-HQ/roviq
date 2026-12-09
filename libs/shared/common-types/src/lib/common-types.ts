// biome-ignore-all lint/suspicious/noTemplateCurlyInString: '${user.id}' strings are CASL condition placeholders, not JS templates
import type { ForcedSubject, MongoAbility, RawRuleOf } from '@casl/ability';
import type { FeatureOverride } from './features.ts';

// CASL Actions
export const AppAction = {
  /** Superuser action — implies all other actions; granted only to institute admins and platform admins */
  Manage: 'manage',
  /** Create a new resource (e.g. enroll a student, add a section). Checked before INSERT operations */
  Create: 'create',
  /** View/list a resource. The most common action; almost every role has Read on some subjects */
  Read: 'read',
  /** Modify an existing resource (e.g. mark attendance, edit timetable). Checked before UPDATE operations */
  Update: 'update',
  /** Permanently remove or soft-delete a resource. Typically restricted to admin roles */
  Delete: 'delete',
  /** Update institute basic info (name, code, contact, address) — more restricted than full Update */
  UpdateInfo: 'update_info',
  /** Update institute visual branding (logo, colors, theme) */
  UpdateBranding: 'update_branding',
  /** Update institute operational config (attendance type, shifts, grading, strength norms) */
  UpdateConfig: 'update_config',
  /** Approve a pending entity (e.g. PENDING_APPROVAL → PENDING for institutes) */
  Approve: 'approve',
  /** Activate an entity (PENDING/INACTIVE/SUSPENDED → ACTIVE) — requires setup completion */
  Activate: 'activate',
  /** Deactivate an active entity (ACTIVE → INACTIVE) */
  Deactivate: 'deactivate',
  /** Suspend an entity for policy/compliance reasons (any → SUSPENDED) */
  Suspend: 'suspend',
  /** Reject a pending entity (PENDING_APPROVAL → REJECTED) — terminal state */
  Reject: 'reject',
  /** Archive an academic year — transition to read-only state */
  Archive: 'archive',
  /** Assign a teacher to a section */
  AssignTeacher: 'assign_teacher',
  /** View aggregate statistics for an entity (dashboard metrics) */
  ViewStatistics: 'view_statistics',
  /** Restore a soft-deleted resource from trash — typically platform admin only */
  Restore: 'restore',
  /** Allows a platform admin to act as another user within an institute for debugging/support purposes */
  Impersonate: 'impersonate',
  /** Re-publish or discard a dead-lettered NATS message — platform admin DLQ reader (ROV-19) */
  Replay: 'replay',
  /** Withdraw (cancel) an application, e.g. a leave. Applicants hold it for their own pending ones. */
  Withdraw: 'withdraw',
  /** Enter marks and assessments of an exam, apart from running it (create, schedule, lock, publish) */
  EnterMarks: 'enter_marks',
  /** Read the marks sheet and the computed results of an exam */
  ReadMarks: 'read_marks',
} as const;

export type AppAction = (typeof AppAction)[keyof typeof AppAction];

// CASL Subjects — must match Drizzle table/entity names
export const AppSubject = {
  /** Wildcard subject — when paired with Manage, grants full access to every resource */
  All: 'all',
  /** Academic year / session (e.g. 2025-26). Controls term dates, fee cycles, and promotions */
  AcademicYear: 'AcademicYear',
  /** The institute (tenant) itself — settings, branding, onboarding status */
  Institute: 'Institute',
  /** Any user account (staff, teacher, parent). Distinct from Student, which is an enrollment record */
  User: 'User',
  /** Custom or default role within an institute — controls which abilities a membership carries */
  Role: 'Role',
  /** Student enrollment record linked to a section and academic year */
  Student: 'Student',
  /** A class section (e.g. "10-A"). Students and timetables are scoped to sections */
  Section: 'Section',
  /** A grade/class level (e.g. "Class 10"). Sections belong to a standard */
  Standard: 'Standard',
  /** An academic subject (e.g. "Mathematics"). Linked to timetable slots and teachers */
  Subject: 'Subject',
  /** Weekly timetable grid — maps time slots to subjects, teachers, and sections */
  Timetable: 'Timetable',
  /** Daily attendance records for students. Teachers create/update; students can only read their own */
  Attendance: 'Attendance',
  /**
   * Editing attendance after its same-day window closed (audited). Separate from Attendance so
   * section-scoped `manage Attendance` grants never imply it.
   */
  AttendanceOverride: 'AttendanceOverride',
  /** Leave applications (student + staff) — apply, approve, reject, cancel. Feeds attendance auto-seed */
  Leave: 'Leave',
  /** Institute holiday calendar — admins publish, attendance consults to block session creation */
  Holiday: 'Holiday',
  /** Immutable log of user actions for compliance and debugging. Read-only for all roles */
  AuditLog: 'AuditLog',
  /** Platform-level pricing plan that institutes subscribe to (e.g. Starter, Pro) */
  SubscriptionPlan: 'SubscriptionPlan',
  /** An institute's active subscription to a plan — tracks billing interval, status, and renewal */
  Subscription: 'Subscription',
  /** A billing invoice generated for a subscription period. Tracks payment status and due dates */
  Invoice: 'Invoice',
  /** A payment record created when a gateway processes a charge (immutable, append-only) */
  Payment: 'Payment',
  /** Razorpay or Cashfree gateway credentials configured for a reseller */
  PaymentGatewayConfig: 'PaymentGatewayConfig',
  /** Reseller billing dashboard — aggregate metrics, revenue, MRR */
  BillingDashboard: 'BillingDashboard',
  /** Reseller account itself — platform admin manages tier, suspension, branding, assigned institutes */
  Reseller: 'Reseller',
  /** A reseller's own staff (reseller_memberships) — invite, change role, deactivate */
  ResellerTeam: 'ResellerTeam',
  /** A logical group of institutes managed together (e.g. a franchise or trust with multiple branches) */
  InstituteGroup: 'InstituteGroup',
  /** DPDP Act 2023 parental consent record — append-only audit trail for data processing purposes */
  Consent: 'Consent',
  /** The institute's versioned privacy notice. Publishing and its history; every member reads the current one */
  PrivacyNotice: 'PrivacyNotice',
  /**
   * A concern about personal data raised by a member. The subject covers the staff side: reading
   * every grievance of the institute and answering. A member raises and reads their own without it.
   */
  Grievance: 'Grievance',
  /** A request to erase a student's personal data, its decision and its result */
  DataErasureRequest: 'DataErasureRequest',
  /** Automated service account for notifications, integrations, chatbots, and bulk operations */
  Bot: 'Bot',
  /** Pre-admission enquiry from a prospective parent/student */
  Enquiry: 'Enquiry',
  /** Formal admission application with form data and status lifecycle */
  Application: 'Application',
  /** Guardian/parent linked to one or more students */
  Guardian: 'Guardian',
  /** Dynamic group — rule-based, composite, or static membership */
  Group: 'Group',
  /** Staff member profile — teacher, admin, support staff */
  Staff: 'Staff',
  /** Confidential counselor session notes — restricted to counselor + admin */
  CounselorNotes: 'CounselorNotes',
  /** Student health/medical records — restricted to nurse + admin + counselor */
  HealthRecord: 'HealthRecord',
  /** Transfer Certificate — issue/approve for outgoing students */
  TC: 'TC',
  /** One department's sign-off on a TC request; a role holds it for its own department */
  TcClearance: 'TcClearance',
  /** Extracurricular activity or time-bound event */
  Activity: 'Activity',
  /** Fee structure, transactions, and concessions */
  Fee: 'Fee',
  /** Examination scheduling, marks entry, and results */
  Exam: 'Exam',
  /** Configurable grade scheme (mark→grade bands) + co-scholastic scales */
  GradingScheme: 'GradingScheme',
  /** Student report card / progress report */
  ReportCard: 'ReportCard',
  /** System configuration and infrastructure settings */
  SystemConfig: 'SystemConfig',
  /** Sports team roster and competitions */
  SportsTeam: 'SportsTeam',
  /** Library book transactions */
  LibraryTransaction: 'LibraryTransaction',
  /** Bus transport routes and student assignments */
  BusRoute: 'BusRoute',
  /** Hostel room assignments */
  HostelRoom: 'HostelRoom',
  /** General certificate (bonafide, character, study, etc.) from template */
  Certificate: 'Certificate',
  /** The wording, fields and approval chain an institute issues a certificate from */
  CertificateTemplate: 'CertificateTemplate',
  /** Compliance data export — UDISE+ DCF, CBSE Registration, RTE, AWR reports */
  Export: 'Export',
  /** Dead-lettered NATS message — platform admin inspects, replays, or discards (ROV-19) */
  DlqMessage: 'DlqMessage',
  /** One attempt to send a notification outside the app — platform support reads every one (ROV-314), an institute its own (ROV-327) */
  NotificationDelivery: 'NotificationDelivery',
  /** A WhatsApp number messages are sent from, the platform's or an institute's (ROV-319) */
  MessagingSender: 'MessagingSender',
  /** Platform infrastructure health — dependency status, stream lag, alerts (ROV-184) */
  SystemHealth: 'SystemHealth',
} as const;

export type AppSubject = (typeof AppSubject)[keyof typeof AppSubject];

// The ability type used across backend and frontend
export type AppAbility = MongoAbility<[AppAction, AppSubject | ForcedSubject<AppSubject>]>;

/** The value of the `sectionSubject` condition field: one subject taught in one section. */
export function sectionSubjectKey(sectionId: string, subjectId: string): string {
  return `${sectionId}:${subjectId}`;
}

// Raw rule shape stored in DB and sent to frontend
export type AbilityRule = RawRuleOf<AppAbility>;

// Default role names — 22 institute roles (ROV-166)
export const DefaultRoles = {
  /** Full control over the institute — manages users, roles, billing, and settings */
  InstituteAdmin: 'institute_admin',
  /** Senior academic leader — manages students, staff, sections; approves TCs */
  Principal: 'principal',
  /** Same as principal minus TC approval */
  VicePrincipal: 'vice_principal',
  /** Manages academic structure — standards, subjects; reads students and staff */
  AcademicCoordinator: 'academic_coordinator',
  /** Front office — manages student CRUD, enquiries, applications; reads Aadhaar/income */
  AdminClerk: 'admin_clerk',
  /** Finance — reads students, manages fees, reads TC for dues clearance */
  Accountant: 'accountant',
  /** Manages own section's students, attendance, and guardian contact */
  ClassTeacher: 'class_teacher',
  /** @deprecated Use ClassTeacher. Kept for backward compatibility with existing code. */
  Teacher: 'class_teacher',
  /** Reads students in own subject sections, manages assessments */
  SubjectTeacher: 'subject_teacher',
  /** Reads students, manages activities */
  ActivityTeacher: 'activity_teacher',
  /** Reads students in own subject sections, reads timetable */
  LabAssistant: 'lab_assistant',
  /** Reads students, manages library transactions */
  Librarian: 'librarian',
  /** Reads student bus route fields, manages routes */
  TransportIncharge: 'transport_incharge',
  /** Reads student hostel fields, manages rooms */
  HostelWarden: 'hostel_warden',
  /** Manages confidential counselor notes — NOT visible to principal */
  Counselor: 'counselor',
  /** Reads students, manages sports teams */
  SportsCoach: 'sports_coach',
  /** Manages bots and system configuration */
  ITAdmin: 'it_admin',
  /** Front desk — manages enquiries, reads basic student info only */
  Receptionist: 'receptionist',
  /** Reads students, manages exams and report cards */
  ExamCoordinator: 'exam_coordinator',
  /** Reads student medical info, manages health records */
  Nurse: 'nurse',
  /** No student data: institute info and their own profile (ROV-217) */
  SupportStaff: 'support_staff',
  /** Enrolled learner — reads own data only */
  Student: 'student',
  /** Guardian — reads linked children, manages consent */
  Parent: 'parent',
} as const;

export type DefaultRole = (typeof DefaultRoles)[keyof typeof DefaultRoles];

const FULL_CONTROL_RANK = 100;
const CUSTOM_ROLE_RANK = 50;

/**
 * Seniority of the default institute roles. A user may impersonate only
 * members whose role ranks strictly below their own.
 */
export const INSTITUTE_ROLE_RANK: Record<DefaultRole, number> = {
  // Full control of the institute
  institute_admin: FULL_CONTROL_RANK,
  // Head of the institute
  principal: 90,
  // Deputy head
  vice_principal: 80,
  // Academic and technical leads
  academic_coordinator: 70,
  it_admin: 70,
  // Office and examination staff
  exam_coordinator: 60,
  admin_clerk: 60,
  accountant: 60,
  // Teaching and specialist staff
  class_teacher: 50,
  subject_teacher: 50,
  activity_teacher: 50,
  lab_assistant: 50,
  librarian: 50,
  transport_incharge: 50,
  hostel_warden: 50,
  counselor: 50,
  sports_coach: 50,
  receptionist: 50,
  nurse: 50,
  // Non-teaching support
  support_staff: 40,
  // Learners and their guardians
  student: 10,
  parent: 10,
};

function isDefaultRole(name: string): name is DefaultRole {
  return Object.hasOwn(INSTITUTE_ROLE_RANK, name);
}

/**
 * Rank of an institute role. A role that grants `manage all` ranks with the
 * institute admin whatever it is called; other custom roles rank as staff.
 */
export function instituteRoleRank(
  roleName: string,
  abilities: readonly { action: unknown; subject: unknown }[],
): number {
  const fullControl = abilities.some(
    (rule) => rule.action === AppAction.Manage && rule.subject === AppSubject.All,
  );
  if (fullControl) return FULL_CONTROL_RANK;
  return isDefaultRole(roleName) ? INSTITUTE_ROLE_RANK[roleName] : CUSTOM_ROLE_RANK;
}

/**
 * Roles a non-admin impersonator (the principal by default) may act as. Other
 * staff roles hold abilities a principal lacks (fees, health records,
 * counselor notes, system settings), so only a full-control role reaches them.
 */
const OPEN_IMPERSONATION_TARGETS: ReadonlySet<string> = new Set<DefaultRole>([
  'class_teacher',
  'subject_teacher',
  'activity_teacher',
  'student',
  'parent',
]);

/** An institute role as the assignment rules see it. */
export interface AssignableRole extends RankedRole {
  /** A default role is ranked by its name. A custom role may carry any name, so its name says nothing. */
  isDefault: boolean;
}

/** Roles that come with a student or guardian record, never with a staff record. */
const NON_STAFF_ROLES: ReadonlySet<string> = new Set<DefaultRole>(['student', 'parent']);

const assignmentRank = (role: AssignableRole) =>
  instituteRoleRank(role.isDefault ? role.name : '', role.abilities);

/**
 * Whether a member holding `actor` may give a staff member the role `target`. A default role
 * must rank strictly below the actor's own. A custom role can hold anything, so only a role
 * with full control gives one. `student` and `parent` are never staff roles.
 */
export function canAssignStaffRole(actor: AssignableRole, target: AssignableRole): boolean {
  if (!target.isDefault) return assignmentRank(actor) === FULL_CONTROL_RANK;
  if (!isDefaultRole(target.name) || NON_STAFF_ROLES.has(target.name)) return false;
  return assignmentRank(target) < assignmentRank(actor);
}

/**
 * Whether a member holding `actor` may take the role `current` away from a staff member: the
 * same rule, and a role with full control is never taken away, whatever it is called.
 */
export function canReplaceStaffRole(actor: AssignableRole, current: AssignableRole): boolean {
  return assignmentRank(current) < FULL_CONTROL_RANK && canAssignStaffRole(actor, current);
}

interface RankedRole {
  name: string;
  abilities: readonly { action: unknown; subject: unknown }[];
}

/**
 * Whether a member holding `actor` may impersonate a member holding `target`
 * inside one institute. The target must rank strictly below the actor; unless
 * the actor has full control, it must also be a teacher, student or parent.
 */
export function canImpersonateInstituteRole(actor: RankedRole, target: RankedRole): boolean {
  const actorRank = instituteRoleRank(actor.name, actor.abilities);
  if (instituteRoleRank(target.name, target.abilities) >= actorRank) return false;
  return actorRank === FULL_CONTROL_RANK || OPEN_IMPERSONATION_TARGETS.has(target.name);
}

// Auth scopes are now exported from `./enums/auth` (canonical X_VALUES + type
// + const-object pattern, per the backend-service skill enum convention).
// Existing `import type { AuthScope } from '@roviq/common-types'` keeps working
// because `enums/auth` is re-exported by the package's barrel.

/**
 * Origin string for synthetic (non-JWT) request contexts. Tagged with the
 * caller's class so audit reviewers can trace causality even though the
 * actor UUID is the placeholder. Required by the `mk*Ctx` factories.
 *   - `workflow:<temporal-workflow-name>`     — Temporal activity / worker
 *   - `consumer:<event-pattern-name>`         — NATS / event-handler consumer
 *   - `seeder:<seed-script-name>`             — bootstrap / migration seeder
 *   - `test:<suite-or-fixture-name>`          — integration / e2e test fixtures
 *   - `service:<service-name>`                — internal cross-scope service call
 *   - `repository:<repo-name>`                — repository helper outside a JWT
 *   - `loader:<loader-name>`                  — GraphQL DataLoader cross-scope read
 */
export type SyntheticOrigin =
  | `workflow:${string}`
  | `consumer:${string}`
  | `seeder:${string}`
  | `test:${string}`
  | `service:${string}`
  | `repository:${string}`
  | `loader:${string}`;

// Authenticated user shape attached by JWT strategy.
// Discriminated branded union — the readonly `_scope` brand forces narrowing
// (via the assert helpers in @roviq/auth-backend) before the DB wrappers will
// accept the context, giving compile-time scope/RLS-role alignment.
interface AuthUserBase {
  userId: string;
  membershipId: string;
  roleId: string;
  type: 'access';
  /** ROV-96 — true when the user was created with a temp password and must rotate it before any other operation. */
  mustChangePassword?: boolean;
  /** `users.token_version` the access token was issued with; an older one is refused. */
  tokenVersion?: number;
  /** True on the access token a sign-in code issued; gone after the first refresh. Lets `setPassword` skip the current password. */
  codeSignIn?: boolean;
  // Impersonation fields
  isImpersonated?: boolean;
  impersonatorId?: string;
  impersonationSessionId?: string;
  /** The impersonator may look but not change anything (a reseller role below full admin). */
  impersonationReadOnly?: boolean;
}

export interface PlatformContext extends AuthUserBase {
  readonly _scope: 'platform';
  scope: 'platform';
}

export interface ResellerContext extends AuthUserBase {
  readonly _scope: 'reseller';
  scope: 'reseller';
  resellerId: string;
}

export interface InstituteContext extends AuthUserBase {
  readonly _scope: 'institute';
  scope: 'institute';
  tenantId: string;
  resellerId?: string;
}

export type AuthUser = PlatformContext | ResellerContext | InstituteContext;

/**
 * Marker mixed into the return type of `mk*Ctx` factories. Identifies the
 * originating workflow / consumer / seeder so audit rows produced inside a
 * synthetic context are attributable even though `actorId` is the
 * placeholder UUID. Absent on JWT-driven contexts — narrow with
 * `isSyntheticContext` before reading.
 */
export interface SyntheticContextMarker {
  syntheticOrigin: SyntheticOrigin;
}

export type SyntheticPlatformContext = PlatformContext & SyntheticContextMarker;
export type SyntheticResellerContext = ResellerContext & SyntheticContextMarker;
export type SyntheticInstituteContext = InstituteContext & SyntheticContextMarker;
export type SyntheticAuthUser =
  | SyntheticPlatformContext
  | SyntheticResellerContext
  | SyntheticInstituteContext;

/**
 * The person behind a verified token, of any scope: what `withUser()` accepts. A synthetic
 * context (one that carries `syntheticOrigin`) is not assignable.
 */
export type SignedInUser = AuthUser & { syntheticOrigin?: never };

/** Type guard — narrows AuthUser to its synthetic-context subtype if tagged. */
export function isSyntheticContext(u: AuthUser): u is SyntheticAuthUser {
  return (
    'syntheticOrigin' in u &&
    typeof (u as { syntheticOrigin?: unknown }).syntheticOrigin === 'string'
  );
}

// Billing feature limits (JSON scalar in GraphQL, used by both frontend and backend)
// Canonical source: @roviq/ee-billing-types FeatureLimits
export interface FeatureLimits {
  maxStudents: number | null;
  maxStaff: number | null;
  maxStorageMb: number | null;
  auditLogRetentionDays: number;
  features: string[];
}

/** Entitlements when EE is disabled — everything unlimited */
export const UNLIMITED_ENTITLEMENTS: FeatureLimits = {
  maxStudents: null,
  maxStaff: null,
  maxStorageMb: null,
  auditLogRetentionDays: 1095,
  features: [],
};

/** Sensible defaults for plans without explicit entitlements */
export const DEFAULT_ENTITLEMENTS: FeatureLimits = {
  maxStudents: 500,
  maxStaff: 50,
  maxStorageMb: 5120,
  auditLogRetentionDays: 90,
  features: [],
};

/** OSS interface for reading subscription entitlements. EE provides the implementation. */
export interface SubscriptionEntitlements {
  plan: { entitlements: FeatureLimits };
  /** Feature keys of the institute's active add-ons. */
  addonFeatures: readonly string[];
  featureOverrides: readonly FeatureOverride[];
}

export interface SubscriptionReader {
  findActiveByTenant(tenantId: string): Promise<SubscriptionEntitlements | null>;
}
export const SUBSCRIPTION_READER = Symbol('SUBSCRIPTION_READER');

/** OSS side of billing's suspension of an institute. EE billing calls it; OSS provides it. */
export interface InstituteBillingAccess {
  /**
   * Suspends an ACTIVE institute as billing. `already_suspended`: billing had suspended it;
   * `held`: a person holds it in another status (INACTIVE, their own suspension, not yet
   * active), so billing leaves it; `missing`: no live institute.
   */
  suspendForBilling(
    instituteId: string,
  ): Promise<'suspended' | 'already_suspended' | 'held' | 'missing'>;
  /** Lifts a suspension billing set; one a person set is left as it is. */
  liftBillingSuspension(instituteId: string): Promise<'lifted' | 'unchanged'>;
}
export const INSTITUTE_BILLING_ACCESS = Symbol('INSTITUTE_BILLING_ACCESS');

/**
 * CASL ability definitions for 22 institute roles (ROV-166).
 *
 * Key field-level restrictions:
 * - CounselorNotes: ONLY counselor + institute_admin (NOT principal)
 * - Aadhaar/PAN: ONLY admin_clerk + principal (via fields property)
 * - Annual income: ONLY admin_clerk (RTE eligibility)
 * - Medical info: ONLY nurse + institute_admin + counselor
 * - Caste, religion, social category, BPL, minority, disability: ONLY institute_admin, principal,
 *   vice_principal, admin_clerk, class_teacher (ROV-217)
 * - class_teacher: section-scoped via $user.assignedSections condition
 * - student: own data only via $user.sub condition
 * - parent: linked children only via $user.linkedStudentIds
 * - report cards: students and parents read published ones of their own (ROV-217)
 */
/**
 * Self-service abilities granted to every institute role. Every user can
 * read and update their own profile — scoped by userId condition so they
 * cannot access other users' data.
 */
const SELF_SERVICE_ABILITIES: AbilityRule[] = [
  { action: 'read', subject: 'User', conditions: { userId: '$user.sub' } },
  { action: 'update', subject: 'User', conditions: { userId: '$user.sub' } },
];

/** Institute actions no institute role may hold — they act on the tenant itself. */
const PLATFORM_ONLY_INSTITUTE_ACTIONS: AppAction[] = [
  'create',
  'update',
  'delete',
  'restore',
  'approve',
  'reject',
  'activate',
  'deactivate',
  'suspend',
  'view_statistics',
];

export const DEFAULT_ROLE_ABILITIES: Record<DefaultRole, AbilityRule[]> = {
  // ── 1. institute_admin — full control of its own institute ──
  // Institute lifecycle and institute groups are platform/reseller matters; later rules win.
  institute_admin: [
    { action: 'manage', subject: 'all' },
    { action: 'manage', subject: 'InstituteGroup', inverted: true },
    { action: 'read', subject: 'InstituteGroup' },
    ...PLATFORM_ONLY_INSTITUTE_ACTIONS.map(
      (action): AbilityRule => ({ action, subject: 'Institute', inverted: true }),
    ),
  ],

  // ── 2. principal — manages students, staff, sections; approves TCs ──
  principal: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Student' },
    { action: 'manage', subject: 'Staff' },
    { action: 'manage', subject: 'Section' },
    { action: 'manage', subject: 'Standard' },
    { action: 'manage', subject: 'Subject' },
    { action: 'manage', subject: 'Timetable' },
    { action: 'manage', subject: 'Exam' },
    { action: 'manage', subject: 'GradingScheme' },
    { action: 'manage', subject: 'ReportCard' },
    { action: 'manage', subject: 'TC' },
    // Sees every department's desk; clearing in a department's place is the override (manage TC).
    { action: 'manage', subject: 'TcClearance' },
    // Reads certificates and signs off a step of a template's approval chain held by the role.
    { action: 'read', subject: 'Certificate' },
    { action: 'approve', subject: 'Certificate' },
    { action: 'reject', subject: 'Certificate' },
    { action: 'read', subject: 'AuditLog' },
    // Who received each notification, on every channel (ROV-327).
    { action: 'read', subject: 'NotificationDelivery' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'Guardian' },
    // Admitting a student includes adding or linking their guardian (ROV-411).
    { action: 'create', subject: 'Guardian' },
    { action: 'read', subject: 'Group' },
    // Principal can read Aadhaar/PAN (via fields)
    { action: 'read', subject: 'Student', fields: ['aadhaar', 'pan'] },
    // Principal manages leave approvals + institute-wide holidays.
    { action: 'manage', subject: 'Leave' },
    { action: 'manage', subject: 'Holiday' },
    // Reads and answers the grievances members raise about their personal data.
    { action: 'manage', subject: 'Grievance' },
    // Records, decides and follows requests to erase a student's data; the setup is the admin's.
    { action: 'manage', subject: 'DataErasureRequest' },
    // Support: act as a teacher, student or parent ranked below (INSTITUTE_ROLE_RANK).
    { action: 'impersonate', subject: 'User' },
  ],

  // ── 3. vice_principal — same as principal minus TC approval ──
  vice_principal: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Student' },
    { action: 'manage', subject: 'Staff' },
    { action: 'manage', subject: 'Section' },
    { action: 'manage', subject: 'Standard' },
    { action: 'manage', subject: 'Subject' },
    { action: 'manage', subject: 'Timetable' },
    { action: 'manage', subject: 'Exam' },
    { action: 'manage', subject: 'GradingScheme' },
    { action: 'manage', subject: 'ReportCard' },
    { action: 'read', subject: 'TC' },
    { action: 'read', subject: 'AuditLog' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'Guardian' },
    // Admitting a student includes adding or linking their guardian (ROV-411).
    { action: 'create', subject: 'Guardian' },
    { action: 'read', subject: 'Group' },
    // Vice-principal can approve/reject leaves and publish holidays.
    { action: 'manage', subject: 'Leave' },
    { action: 'manage', subject: 'Holiday' },
  ],

  // ── 4. academic_coordinator ─────────────────────────────
  academic_coordinator: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Standard' },
    { action: 'manage', subject: 'Subject' },
    { action: 'manage', subject: 'Timetable' },
    { action: 'manage', subject: 'Exam' },
    { action: 'manage', subject: 'GradingScheme' },
    { action: 'manage', subject: 'ReportCard' },
    { action: 'read', subject: 'Student' },
    { action: 'read', subject: 'Staff' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'Group' },
    // Coordinator views (but does not approve) leaves + published holidays.
    { action: 'read', subject: 'Leave' },
    { action: 'read', subject: 'Holiday' },
  ],

  // ── 5. admin_clerk — CRUD students, enquiries, applications; reads Aadhaar/income ──
  admin_clerk: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Student' },
    { action: 'manage', subject: 'Enquiry' },
    { action: 'manage', subject: 'Application' },
    { action: 'read', subject: 'Staff' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Institute' },
    // Aadhaar + annual income access for RTE verification
    { action: 'read', subject: 'Student', fields: ['aadhaar', 'pan', 'annual_income'] },
    // Admitting a student includes adding or linking their guardian (ROV-411).
    { action: 'create', subject: 'Guardian' },
    { action: 'read', subject: 'Guardian' },
    // Clerks file leave applications on behalf of users + read holiday list.
    { action: 'create', subject: 'Leave' },
    { action: 'read', subject: 'Leave' },
    { action: 'read', subject: 'Holiday' },
    // Records a written erasure request and follows it; approving is not theirs.
    { action: 'create', subject: 'DataErasureRequest' },
    { action: 'read', subject: 'DataErasureRequest' },
  ],

  // ── 6. accountant ───────────────────────────────────────
  accountant: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'Fee' },
    { action: 'read', subject: 'TC' },
    { action: 'update', subject: 'TcClearance', conditions: { department: 'ACCOUNTS' } },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'AcademicYear' },
  ],

  // ── 7. class_teacher — section-scoped ───────────────────
  class_teacher: [
    ...SELF_SERVICE_ABILITIES,
    {
      action: 'read',
      subject: 'Student',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    {
      action: 'manage',
      subject: 'Attendance',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    // An earlier day of their own sections: open a missed day and correct a mark. Each such edit
    // is its own audit event. Reassigning or deleting a past register stays with the admin.
    {
      action: 'create',
      subject: 'AttendanceOverride',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    {
      action: 'update',
      subject: 'AttendanceOverride',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    {
      action: 'read',
      subject: 'Guardian',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Subject' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'Timetable' },
    { action: 'read', subject: 'Group' },
    // A class teacher teaches subjects too: the exam rules of a subject teacher, on the same rows.
    { action: 'read', subject: 'Exam' },
    {
      action: 'enter_marks',
      subject: 'Exam',
      conditions: { sectionSubject: { $in: '$user.assignedSectionSubjects' } },
    },
    {
      action: 'read_marks',
      subject: 'Exam',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    // Class teacher approves leaves for students in their assigned sections.
    {
      action: 'manage',
      subject: 'Leave',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    { action: 'create', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    { action: 'read', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    {
      action: 'withdraw',
      subject: 'Leave',
      conditions: { userId: '$user.membershipId', status: 'PENDING' },
    },
    { action: 'read', subject: 'Holiday' },
  ],

  // ── 8. subject_teacher ──────────────────────────────────
  subject_teacher: [
    ...SELF_SERVICE_ABILITIES,
    {
      action: 'read',
      subject: 'Student',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    { action: 'read', subject: 'Exam' },
    // Marks of the (section, subject) pairs the teacher has in an active timetable. Running an
    // exam belongs to the roles with `manage Exam` (ROV-339).
    {
      action: 'enter_marks',
      subject: 'Exam',
      conditions: { sectionSubject: { $in: '$user.assignedSectionSubjects' } },
    },
    // Marks and results name each student, so they follow the sections the teacher may read
    // students of; plain `read Exam` stays for the exams and datesheets (PD-16).
    {
      action: 'read_marks',
      subject: 'Exam',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Subject' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'Timetable' },
    // Subject teachers file own leave + read the holiday calendar.
    { action: 'create', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    { action: 'read', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    {
      action: 'withdraw',
      subject: 'Leave',
      conditions: { userId: '$user.membershipId', status: 'PENDING' },
    },
    { action: 'read', subject: 'Holiday' },
  ],

  // ── 9. activity_teacher ─────────────────────────────────
  activity_teacher: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'Activity' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 10. lab_assistant ───────────────────────────────────
  lab_assistant: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    {
      action: 'read',
      subject: 'Student',
      conditions: { sectionId: { $in: '$user.assignedSections' } },
    },
    { action: 'read', subject: 'Timetable' },
    { action: 'read', subject: 'Subject' },
    { action: 'update', subject: 'TcClearance', conditions: { department: 'LAB' } },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 11. librarian ───────────────────────────────────────
  librarian: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'LibraryTransaction' },
    { action: 'update', subject: 'TcClearance', conditions: { department: 'LIBRARY' } },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 12. transport_incharge ──────────────────────────────
  transport_incharge: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'BusRoute' },
    { action: 'update', subject: 'TcClearance', conditions: { department: 'TRANSPORT' } },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 13. hostel_warden ───────────────────────────────────
  hostel_warden: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'HostelRoom' },
    { action: 'update', subject: 'TcClearance', conditions: { department: 'HOSTEL' } },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 14. counselor — manages confidential notes (NOT visible to principal) ──
  counselor: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'manage', subject: 'CounselorNotes' },
    { action: 'read', subject: 'Student' },
    { action: 'read', subject: 'HealthRecord' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 15. sports_coach ────────────────────────────────────
  sports_coach: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'SportsTeam' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 16. it_admin ────────────────────────────────────────
  it_admin: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Bot' },
    { action: 'read', subject: 'SystemConfig' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 17. receptionist — manages enquiries, reads basic student info ──
  receptionist: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'manage', subject: 'Enquiry' },
    {
      action: 'read',
      subject: 'Student',
      fields: ['id', 'firstName', 'lastName', 'admissionNumber', 'academicStatus'],
    },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 18. exam_coordinator ────────────────────────────────
  exam_coordinator: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Student' },
    { action: 'manage', subject: 'Exam' },
    { action: 'manage', subject: 'GradingScheme' },
    { action: 'manage', subject: 'ReportCard' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 19. nurse — reads student medical info ──────────────
  nurse: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Student', fields: ['id', 'firstName', 'lastName', 'medicalInfo'] },
    { action: 'manage', subject: 'HealthRecord' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Institute' },
  ],

  // ── 20. support_staff — no student data ──
  support_staff: [...SELF_SERVICE_ABILITIES, { action: 'read', subject: 'Institute' }],

  // ── 21. student — reads own data only ───────────────────
  student: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Student', conditions: { userId: '$user.sub' } },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Subject' },
    { action: 'read', subject: 'Timetable' },
    {
      action: 'read',
      subject: 'ReportCard',
      conditions: { userId: '$user.sub', status: 'PUBLISHED' },
    },
    // Attendance entries reference the student's membership, not their user id.
    { action: 'read', subject: 'Attendance', conditions: { studentId: '$user.membershipId' } },
    // Students can file own leaves + read the holiday calendar.
    { action: 'create', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    { action: 'read', subject: 'Leave', conditions: { userId: '$user.membershipId' } },
    {
      action: 'withdraw',
      subject: 'Leave',
      conditions: { userId: '$user.membershipId', status: 'PENDING' },
    },
    { action: 'read', subject: 'Holiday' },
  ],

  // ── 22. parent (guardian) — reads linked children + manages consent ──
  parent: [
    ...SELF_SERVICE_ABILITIES,
    { action: 'read', subject: 'Student', conditions: { id: { $in: '$user.linkedStudentIds' } } },
    {
      action: 'read',
      subject: 'Attendance',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    {
      action: 'manage',
      subject: 'Consent',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    { action: 'read', subject: 'Institute' },
    { action: 'read', subject: 'AcademicYear' },
    { action: 'read', subject: 'Standard' },
    { action: 'read', subject: 'Section' },
    { action: 'read', subject: 'Subject' },
    { action: 'read', subject: 'Timetable' },
    {
      action: 'read',
      subject: 'ReportCard',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' }, status: 'PUBLISHED' },
    },
    // Guardians file, read and withdraw their children's leaves.
    {
      action: 'create',
      subject: 'Leave',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    {
      action: 'read',
      subject: 'Leave',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    {
      action: 'withdraw',
      subject: 'Leave',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' }, status: 'PENDING' },
    },
    { action: 'read', subject: 'Holiday' },
    // Guardians ask to erase a child's data, follow it, and take their own request back.
    {
      action: 'create',
      subject: 'DataErasureRequest',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    {
      action: 'read',
      subject: 'DataErasureRequest',
      conditions: { studentProfileId: { $in: '$user.linkedStudentIds' } },
    },
    {
      action: 'withdraw',
      subject: 'DataErasureRequest',
      conditions: {
        studentProfileId: { $in: '$user.linkedStudentIds' },
        requestedByMembershipId: '$user.membershipId',
      },
    },
  ],
};

/** Caste, religion and welfare fields: only roles that keep the institute's records see them. */
const DEMOGRAPHIC_FIELDS = [
  'caste',
  'religion',
  'socialCategory',
  'isBpl',
  'isMinority',
  'minorityType',
  'isCwsn',
  'cwsnType',
];
const DEMOGRAPHIC_READERS: ReadonlySet<DefaultRole> = new Set<DefaultRole>([
  'principal',
  'vice_principal',
  'class_teacher',
]);

// Broad read/manage rules must not implicitly disclose sensitive fields.
for (const role of new Set(Object.values(DefaultRoles))) {
  if (role === DefaultRoles.InstituteAdmin || role === DefaultRoles.AdminClerk) continue;
  const fields = ['aadhaar', 'pan', 'annual_income', 'annualIncome', 'counselorNotes'];
  if (role === DefaultRoles.Principal) fields.splice(0, 2);
  if (role === DefaultRoles.Counselor) fields.splice(fields.indexOf('counselorNotes'), 1);
  if (role !== DefaultRoles.Nurse && role !== DefaultRoles.Counselor) fields.push('medicalInfo');
  if (!DEMOGRAPHIC_READERS.has(role)) fields.push(...DEMOGRAPHIC_FIELDS);
  DEFAULT_ROLE_ABILITIES[role].push({ action: 'read', subject: 'Student', fields, inverted: true });
}

/**
 * True when a rule of the ability names this department. A blanket rule (`manage all`,
 * `manage TcClearance`) sees every desk but decides for none: its holder clears a department's
 * entry only through the override, which keeps the reason.
 */
export function holdsTcClearanceDepartment(ability: AppAbility, department: string): boolean {
  return ability
    .rulesFor('update', 'TcClearance')
    .some(
      (rule) =>
        !rule.inverted &&
        rule.conditions !== undefined &&
        rule.conditions.department === department,
    );
}

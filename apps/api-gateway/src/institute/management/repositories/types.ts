import type {
  BoardType,
  IndianState,
  InstituteSuspensionSource,
  TcClearanceDepartment,
} from '@roviq/common-types';
import type {
  I18nContent,
  InstituteAddress,
  InstituteContact,
  InstituteStatus,
  instituteAffiliations,
  instituteBranding,
  instituteConfigs,
  instituteIdentifiers,
  SectionStrengthNorms,
  ShiftConfig,
  TermConfig,
} from '@roviq/database';

export interface InstituteRecord {
  id: string;
  name: Record<string, string>;
  slug: string;
  code: string | null;
  type: string;
  structureFramework: string;
  setupStatus: string;
  contact: InstituteContact;
  address: InstituteAddress | null;
  timezone: string;
  currency: string;
  settings: Record<string, unknown>;
  supportedLocales: string[];
  defaultLocale: string;
  status: InstituteStatus;
  /** Who suspended it; null unless SUSPENDED (and null on a suspended row counts as a person). */
  suspensionSource: InstituteSuspensionSource | null;
  resellerId: string;
  groupId: string | null;
  /** Education levels offered — null/empty for non-school types. */
  departments: string[];
  /** True for demo/sandbox institutes — disables notifications, seeds sample data. */
  isDemo: boolean;
  /** The user setup makes the institute admin; null means setup creates no admin. */
  firstAdminUserId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateInstituteData {
  name: Record<string, string>;
  slug: string;
  code?: string;
  type?: string;
  structureFramework?: string;
  contact?: InstituteContact;
  address?: InstituteAddress;
  departments?: string[];
  resellerId?: string;
  groupId?: string;
  isDemo?: boolean;
  /** Resolved from the request's first admin before the insert. */
  firstAdminUserId: string;
  /** Recorded as a PROVISIONAL affiliation so setup can seed the board's subjects. */
  board?: BoardType;
}

/** A row of a list, with the cursor the next page starts after. */
export type InstituteListRecord = InstituteRecord & { cursor: string };

export interface InstituteSearchParams {
  search?: string;
  status?: string;
  /** Filter by multiple statuses (OR). Takes precedence over `status` if both provided. */
  statuses?: string[];
  type?: string;
  /** Filter by reseller (admin-scope listing). */
  resellerId?: string;
  /** Filter by institute group (admin-scope listing). */
  groupId?: string;
  /** Match on institute address state (case-insensitive exact match). */
  state?: string;
  /** Match on institute address district (case-insensitive exact match). */
  district?: string;
  /** Filter by institute affiliation board (e.g. 'cbse') — joins institute_affiliations. */
  affiliationBoard?: string;
  /** Institutes created on or after this date. */
  createdAfter?: Date;
  /** Institutes created on or before this date. */
  createdBefore?: Date;
  first?: number;
  after?: string;
}

/** Filters of the reseller's own list. */
export interface ResellerInstituteSearchParams {
  search?: string;
  status?: string;
  type?: string;
  groupId?: string;
  /** Only institutes that are in no group. */
  ungrouped?: boolean;
  state?: IndianState;
  /** Part of the district name, any letter case. */
  district?: string;
  first?: number;
  after?: string;
}

export interface KeyCount {
  key: string;
  count: number;
}

export interface InstituteStatistics {
  totalInstitutes: number;
  byStatus: KeyCount[];
  byType: KeyCount[];
  byReseller: Array<{ resellerId: string; count: number }>;
  recentlyCreated: number;
}

/** What an institute edits about itself. Its code is assigned by the platform at creation. */
export interface UpdateInstituteInfoData {
  name?: Record<string, string>;
  contact?: InstituteContact;
  address?: InstituteAddress;
  timezone?: string;
  currency?: string;
  version: number;
}

export interface UpdateInstituteBrandingData {
  /** Undefined keeps the image, null removes it, an id replaces it. */
  logoFileId?: string | null;
  faviconFileId?: string | null;
  coverImageFileId?: string | null;
  primaryColor?: string;
  secondaryColor?: string;
  themeIdentifier?: string;
}

export interface UpdateInstituteConfigData {
  attendanceType?: string;
  openingTime?: string;
  closingTime?: string;
  shifts?: ShiftConfig[];
  notificationPreferences?: Record<string, unknown>;
  payrollConfig?: Record<string, unknown>;
  gradingSystem?: Record<string, unknown>;
  termStructure?: TermConfig[];
  sectionStrengthNorms?: SectionStrengthNorms;
  tcClearanceDepartments?: TcClearanceDepartment[];
}

/** Platform-admin only: change reseller/group ownership of an institute. */
export interface UpdateInstituteOwnershipData {
  /** New reseller id — if provided, must reference an existing active reseller. */
  resellerId?: string;
  /** New institute-group id — pass `null` to explicitly remove the group assignment. */
  groupId?: string | null;
}

/** A soft-deleted institute as the platform recycle bin lists it. */
export interface DeletedInstituteRecord {
  id: string;
  name: I18nContent;
  code: string | null;
  slug: string;
  status: InstituteStatus;
  deletedAt: Date;
}

/** The branding columns the API exposes. */
export type InstituteBrandingRecord = Pick<
  typeof instituteBranding.$inferSelect,
  | 'id'
  | 'logoFileId'
  | 'faviconFileId'
  | 'coverImageFileId'
  | 'primaryColor'
  | 'secondaryColor'
  | 'themeIdentifier'
>;

/** The configuration columns the API exposes. */
export type InstituteConfigRecord = Pick<
  typeof instituteConfigs.$inferSelect,
  | 'id'
  | 'attendanceType'
  | 'openingTime'
  | 'closingTime'
  | 'shifts'
  | 'notificationPreferences'
  | 'payrollConfig'
  | 'gradingSystem'
  | 'termStructure'
  | 'sectionStrengthNorms'
  | 'admissionNumberConfig'
  | 'tcClearanceDepartments'
>;

export type InstituteIdentifierRecord = Pick<
  typeof instituteIdentifiers.$inferSelect,
  'id' | 'type' | 'value' | 'issuingAuthority' | 'validFrom' | 'validTo'
>;

export type InstituteAffiliationRecord = Pick<
  typeof instituteAffiliations.$inferSelect,
  | 'id'
  | 'board'
  | 'affiliationStatus'
  | 'affiliationNumber'
  | 'grantedLevel'
  | 'validFrom'
  | 'validTo'
  | 'nocNumber'
  | 'nocDate'
>;

/** Why the platform rejected the institute. */
export interface InstituteRejectionRecord {
  instituteId: string;
  reason: string;
  rejectedAt: Date;
}

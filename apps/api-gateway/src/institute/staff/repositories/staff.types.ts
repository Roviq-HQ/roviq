import type { EmploymentType, SocialCategory } from '@roviq/common-types';
import type {
  I18nContent,
  staffProfiles,
  staffProfilesLive,
  tenantUserProfilesLive,
} from '@roviq/database';
import type {
  DeleteProfileResult,
  RestoreProfileResult,
} from '../../../auth/membership-lifecycle.ts';
import type { TenantUserProfileFields } from '../../../auth/tenant-user-profile.ts';
import type { SignInState } from '../../sign-in-details/sign-in-status.ts';

type StaffLive = typeof staffProfilesLive.$inferSelect;
type InstituteProfile = typeof tenantUserProfilesLive.$inferSelect;

/** A staff member joined with the institute's copy of their details. */
export type StaffRecord = Pick<
  StaffLive,
  | 'id'
  | 'userId'
  | 'membershipId'
  | 'employeeId'
  | 'designation'
  | 'department'
  | 'dateOfJoining'
  | 'dateOfLeaving'
  | 'employmentType'
  | 'isClassTeacher'
  | 'socialCategory'
  | 'specialization'
  | 'version'
  | 'createdAt'
  | 'updatedAt'
> &
  Pick<
    InstituteProfile,
    'firstName' | 'lastName' | 'gender' | 'dateOfBirth' | 'profileImageFileId'
  > & { role: StaffMemberRole | null };

/** The role of the staff member's membership; null when the membership is gone. */
export interface StaffMemberRole {
  id: string;
  name: I18nContent;
  isDefault: boolean;
}

export type StaffWithSignIn = StaffRecord & SignInState;

export type StaffProfileRow = typeof staffProfiles.$inferSelect;

export interface StaffListQuery {
  department?: string;
  designation?: string;
  employmentType?: EmploymentType;
  isClassTeacher?: boolean;
  search?: string;
  limit: number;
}

export interface CreateStaffData {
  tenantId: string;
  /** A new account, made just before; it has no membership yet. */
  userId: string;
  roleId: string;
  actorId: string;
  /** The caller's membership: its role decides which roles the caller may give. */
  actorMembershipId: string;
  /** Null takes the next free value of the institute's series. */
  employeeId: string | null;
  /** The institute's own record of the person (name and demographics). */
  tenantProfile: TenantUserProfileFields;
  staff: {
    designation: string | null;
    department: string | null;
    dateOfJoining: string;
    employmentType: EmploymentType;
    specialization: string | null;
    socialCategory: SocialCategory | null;
  };
}

/** `employee_id_taken`: another current staff member of the institute has the typed ID. */
export type CreateStaffResult =
  | { kind: 'ok'; row: StaffProfileRow }
  | { kind: 'employee_id_taken' }
  | { kind: 'role_not_found' }
  | { kind: 'role_not_assignable' };

export type RestoreStaffResult = RestoreProfileResult | 'employee_id_taken';

/** As `DeleteProfileResult`, with the deleted row for the `STAFF.left` event. */
export type DeleteStaffResult =
  | Exclude<DeleteProfileResult, { kind: 'deleted' }>
  | { kind: 'deleted'; membershipEnded: boolean; row: StaffProfileRow };

/** Changed staff fields only; an absent key keeps the stored value. */
export type StaffProfilePatch = Partial<
  Pick<
    typeof staffProfiles.$inferInsert,
    | 'designation'
    | 'department'
    | 'employmentType'
    | 'isClassTeacher'
    | 'specialization'
    | 'socialCategory'
  >
>;

export interface UpdateStaffData {
  tenantId: string;
  id: string;
  actorId: string;
  version: number;
  staff: StaffProfilePatch;
  profile: Partial<TenantUserProfileFields>;
}

export type UpdateStaffResult =
  | { kind: 'not_found' }
  | { kind: 'version_mismatch' }
  | { kind: 'ok'; row: StaffProfileRow };

export interface DeletedStaffRecord {
  id: string;
  firstName: InstituteProfile['firstName'];
  lastName: InstituteProfile['lastName'];
  identifier: string | null;
  deletedAt: Date;
}

export interface StaffStatistics {
  total: number;
  active: number;
  classTeachers: number;
  byDepartment: { department: string; count: number }[];
}

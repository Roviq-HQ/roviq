import type { SignInTarget } from '../../sign-in-details/sign-in-details.service.ts';
import type {
  CreateStaffData,
  CreateStaffResult,
  DeletedStaffRecord,
  DeleteStaffResult,
  RestoreStaffResult,
  StaffListQuery,
  StaffStatistics,
  StaffWithSignIn,
  UpdateStaffData,
  UpdateStaffResult,
} from './staff.types.ts';

export abstract class StaffRepository {
  abstract findById(tenantId: string, id: string): Promise<StaffWithSignIn | null>;
  abstract list(tenantId: string, query: StaffListQuery): Promise<StaffWithSignIn[]>;
  /**
   * Membership, the institute's copy of the person's details and the staff profile, in one
   * transaction: nothing is written unless all of it is. A null employee ID takes the next free
   * value of the series; `employee_id_taken` only for a typed ID. Whether the caller may give
   * the role is decided in the same transaction.
   */
  abstract create(data: CreateStaffData): Promise<CreateStaffResult>;
  /** Whether a current staff member of the institute holds this employee ID. */
  abstract isEmployeeIdTaken(tenantId: string, employeeId: string): Promise<boolean>;
  /** Null when the staff profile is not in this institute. */
  abstract findSignInTarget(tenantId: string, id: string): Promise<SignInTarget | null>;
  /** Existence check, versioned update and institute profile change, in one transaction. */
  abstract update(data: UpdateStaffData): Promise<UpdateStaffResult>;
  /**
   * Soft-deletes and stamps the leaving date and, when it was the person's last profile, ends
   * their membership.
   */
  abstract softDelete(
    tenantId: string,
    id: string,
    actorId: string,
    dateOfLeaving: string,
  ): Promise<DeleteStaffResult>;
  abstract listDeleted(tenantId: string): Promise<DeletedStaffRecord[]>;
  /** `employee_id_taken` when a current staff member now holds the deleted row's employee ID. */
  abstract restore(tenantId: string, id: string, actorId: string): Promise<RestoreStaffResult>;
  abstract statistics(tenantId: string): Promise<StaffStatistics>;
}

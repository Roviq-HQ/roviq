import type { AppAbility, FilePurpose } from '@roviq/common-types';
import type {
  CreateFileData,
  FileApplicationDocumentOwner,
  FileDocumentOwner,
  FileLeaveOwner,
  FileRecord,
  ProcessedImageData,
  StorageUsageRecord,
} from './types.ts';

/**
 * Access to `files` as the caller: an institute or a reseller. Owner and actor come from the
 * request context, never from an argument.
 */
export abstract class FileRepository {
  abstract create(data: CreateFileData): Promise<FileRecord>;
  abstract findById(id: string): Promise<FileRecord | null>;
  abstract findByIds(ids: string[]): Promise<FileRecord[]>;
  /** PENDING rows the current user uploaded for `purpose`. */
  abstract findClaimable(ids: string[], purpose: FilePurpose): Promise<FileRecord[]>;
  abstract countPendingByCurrentUser(): Promise<number>;
  /**
   * Bytes of the caller's institute: its own files and the files about its members, split
   * into attached ones and uploads still pending.
   */
  abstract storageUsage(): Promise<StorageUsageRecord>;
  abstract markRejected(id: string): Promise<void>;
  /** PENDING → QUARANTINED. The row stays as the record of the infected upload. */
  abstract markQuarantined(id: string): Promise<void>;
  /** PENDING → READY for verified uploads of the current user; throws FILE_NOT_FOUND otherwise. */
  abstract markReady(ids: string[], purpose: FilePurpose): Promise<void>;
  /** Whether the user has a membership in the caller's institute. */
  abstract isMemberOfCurrentTenant(userId: string): Promise<boolean>;
  /** Records the stored sizes of a pending image; it is WebP from then on. */
  abstract saveProcessedImage(id: string, image: ProcessedImageData): Promise<void>;
  /** Null unless the file is attached to a live leave that `ability` may read. */
  abstract findLeaveForFile(fileId: string, ability: AppAbility): Promise<FileLeaveOwner | null>;
  /**
   * The user document a file is a page of. Null unless the document belongs to a student of
   * this institute whom `ability` may read.
   */
  abstract findStudentDocumentForFile(
    fileId: string,
    ability: AppAbility,
  ): Promise<FileDocumentOwner | null>;
  /**
   * The application document a file is a page of. Null unless it belongs to an application
   * `ability` may read.
   */
  abstract findApplicationDocumentForFile(
    fileId: string,
    ability: AppAbility,
  ): Promise<FileApplicationDocumentOwner | null>;
}

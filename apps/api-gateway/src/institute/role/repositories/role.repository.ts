import type { RoleRecord } from './types.ts';

export abstract class InstituteRoleRepository {
  abstract list(): Promise<RoleRecord[]>;
  abstract searchByName(query: string): Promise<RoleRecord[]>;
  abstract findById(id: string): Promise<RoleRecord | null>;
  abstract updatePrimaryNavSlugs(id: string, slugs: string[]): Promise<RoleRecord>;
}

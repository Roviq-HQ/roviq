import { Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { FileService } from '../../files/file.service.ts';
import type { AdminListUsersFilterInput } from './dto/admin-list-users-filter.input.ts';
import { AdminUserRepository } from './repositories/admin-user.repository.ts';

const DEFAULT_PAGE_SIZE = 20;

@Injectable()
export class AdminUserService {
  constructor(
    private readonly repo: AdminUserRepository,
    private readonly files: FileService,
  ) {}

  async list(filter: AdminListUsersFilterInput) {
    const { edges, hasNextPage, totalCount } = await this.repo.list({
      ...filter,
      first: filter.first ?? DEFAULT_PAGE_SIZE,
    });
    return {
      edges,
      pageInfo: {
        hasNextPage,
        hasPreviousPage: !!filter.after,
        startCursor: edges[0]?.cursor,
        endCursor: edges[edges.length - 1]?.cursor,
      },
      totalCount,
    };
  }

  search(query: string, limit: number) {
    return this.repo.search(query, limit);
  }

  async getUser(userId: string) {
    const user = await this.repo.findDetail(userId);
    if (!user) throw new BusinessException(ErrorCode.NOT_FOUND, 'User not found');
    return user;
  }

  /** 60-second link to one page of a user document. */
  async documentDownloadUrl(fileId: string): Promise<string> {
    const file = await this.repo.findDocumentFile(fileId);
    if (!file) throw new BusinessException(ErrorCode.FILE_NOT_FOUND, 'File not found.');
    return this.files.signedDownloadUrl(file);
  }

  statistics() {
    return this.repo.statistics(new Date());
  }
}

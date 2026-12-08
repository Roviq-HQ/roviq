import { Module } from '@nestjs/common';
import { CryptoModule } from '@roviq/crypto';
import { AuthModule } from '../../auth/auth.module.ts';
import { FilesModule } from '../../files/files.module.ts';
import { GuardianRepositoryModule } from '../guardian/repositories/guardian-repository.module.ts';
import { SignInDetailsModule } from '../sign-in-details/sign-in-details.module.ts';
import { StudentRepositoryModule } from './repositories/student-repository.module.ts';
import { StudentResolver } from './student.resolver.ts';
import { StudentService } from './student.service.ts';
import { StudentAcademicResolver } from './student-academic.resolver.ts';
import { StudentAcademicService } from './student-academic.service.ts';
import {
  BulkImportReportResolver,
  StudentBulkImportResolver,
} from './student-bulk-import.resolver.ts';
import { StudentBulkImportService } from './student-bulk-import.service.ts';
import { StudentEventHandler } from './student-event.handler.ts';
import { StudentIdentifierResolver } from './student-identifier.resolver.ts';
import { StudentIdentifierService } from './student-identifier.service.ts';
import { StudentQueryService } from './student-query.service.ts';
import { StudentReadRepository } from './student-read.repository.ts';
import { BulkStudentImportWorkerService } from './workflows/bulk-student-import.worker.ts';

@Module({
  imports: [
    AuthModule,
    CryptoModule,
    FilesModule,
    GuardianRepositoryModule,
    SignInDetailsModule,
    StudentRepositoryModule,
  ],
  controllers: [StudentEventHandler],
  providers: [
    StudentService,
    StudentQueryService,
    StudentReadRepository,
    StudentResolver,
    StudentIdentifierService,
    StudentIdentifierResolver,
    StudentAcademicService,
    StudentAcademicResolver,
    StudentBulkImportService,
    StudentBulkImportResolver,
    BulkImportReportResolver,
    BulkStudentImportWorkerService,
  ],
  exports: [StudentService],
})
export class StudentModule {}

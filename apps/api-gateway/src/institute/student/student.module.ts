import { Module } from '@nestjs/common';
import { CryptoModule } from '@roviq/crypto';
import { AuthModule } from '../../auth/auth.module';
import { FilesModule } from '../../files/files.module';
import { GuardianRepositoryModule } from '../guardian/repositories/guardian-repository.module';
import { SignInDetailsModule } from '../sign-in-details/sign-in-details.module';
import { StudentRepositoryModule } from './repositories/student-repository.module';
import { StudentResolver } from './student.resolver';
import { StudentService } from './student.service';
import { StudentAcademicResolver } from './student-academic.resolver';
import { StudentAcademicService } from './student-academic.service';
import {
  BulkImportReportResolver,
  StudentBulkImportResolver,
} from './student-bulk-import.resolver';
import { StudentBulkImportService } from './student-bulk-import.service';
import { StudentEventHandler } from './student-event.handler';
import { StudentIdentifierResolver } from './student-identifier.resolver';
import { StudentIdentifierService } from './student-identifier.service';
import { StudentQueryService } from './student-query.service';
import { StudentReadRepository } from './student-read.repository';
import { BulkStudentImportWorkerService } from './workflows/bulk-student-import.worker';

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

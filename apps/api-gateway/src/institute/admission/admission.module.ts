import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { FilesModule } from '../../files/files.module';
import { InstituteRepositoryModule } from '../management/repositories/institute-repository.module';
import { AdmissionService } from './admission.service';
import { AdmissionQueryService } from './admission-query.service';
import { AdmissionReadRepository } from './admission-read.repository';
import { ApplicationResolver } from './application.resolver';
import { ApplicationDocumentRepository } from './application-document.repository';
import { ApplicationDocumentResolver } from './application-document.resolver';
import { ApplicationDocumentService } from './application-document.service';
import { ApplicationFieldResolver } from './application-field.resolver';
import { AssigneeLoaders } from './assignee.loaders';
import { EnquiryResolver } from './enquiry.resolver';
import { EnquiryFieldResolver } from './enquiry-field.resolver';
import { InstituteTimezoneLoader } from './institute-timezone.loader';
import { AdmissionRepositoryModule } from './repositories/admission-repository.module';
import { StandardNameLoaders } from './standard-name.loaders';
import { StudentAdmissionWorkerService } from './workflows/student-admission.worker';

@Module({
  imports: [AuthModule, FilesModule, InstituteRepositoryModule, AdmissionRepositoryModule],
  providers: [
    AdmissionService,
    AdmissionQueryService,
    AdmissionReadRepository,
    EnquiryResolver,
    EnquiryFieldResolver,
    AssigneeLoaders,
    ApplicationResolver,
    ApplicationFieldResolver,
    StandardNameLoaders,
    InstituteTimezoneLoader,
    ApplicationDocumentRepository,
    ApplicationDocumentService,
    ApplicationDocumentResolver,
    StudentAdmissionWorkerService,
  ],
  exports: [AdmissionService],
})
export class AdmissionModule {}

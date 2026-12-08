import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { FilesModule } from '../../files/files.module.ts';
import { InstituteRepositoryModule } from '../management/repositories/institute-repository.module.ts';
import { AdmissionService } from './admission.service.ts';
import { AdmissionQueryService } from './admission-query.service.ts';
import { AdmissionReadRepository } from './admission-read.repository.ts';
import { ApplicationResolver } from './application.resolver.ts';
import { ApplicationDocumentRepository } from './application-document.repository.ts';
import { ApplicationDocumentResolver } from './application-document.resolver.ts';
import { ApplicationDocumentService } from './application-document.service.ts';
import { ApplicationFieldResolver } from './application-field.resolver.ts';
import { AssigneeLoaders } from './assignee.loaders.ts';
import { EnquiryResolver } from './enquiry.resolver.ts';
import { EnquiryFieldResolver } from './enquiry-field.resolver.ts';
import { InstituteTimezoneLoader } from './institute-timezone.loader.ts';
import { AdmissionRepositoryModule } from './repositories/admission-repository.module.ts';
import { StandardNameLoaders } from './standard-name.loaders.ts';
import { StudentAdmissionWorkerService } from './workflows/student-admission.worker.ts';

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

import { Module } from '@nestjs/common';
import { DRIZZLE_DB, type DrizzleDB } from '@roviq/database';
import { StorageClient } from '@roviq/storage';
import { TemporalClientModule } from '@roviq/temporal';
import { FilesModule } from '../../files/files.module.ts';
import { WorkflowFileStore } from '../../files/workflow-file-store.ts';
import { PdfModule } from '../../pdf/pdf.module.ts';
import { CertificateResolver } from './certificate.resolver.ts';
import { CertificateService } from './certificate.service.ts';
import { CertificatePdfResolver, TcPdfResolver } from './certificate-pdf.resolver.ts';
import { CertificatePdfService } from './certificate-pdf.service.ts';
import { CertificateTemplateResolver } from './certificate-template.resolver.ts';
import { CertificateTemplateService } from './certificate-template.service.ts';
import { ComplianceExportModule } from './compliance-export.module.ts';
import { ComplianceExportResolver } from './compliance-export.resolver.ts';
import { CertificateDrizzleRepository } from './repositories/certificate.drizzle-repository.ts';
import { CertificateRepository } from './repositories/certificate.repository.ts';
import { TcDrizzleRepository } from './repositories/tc.drizzle-repository.ts';
import { TcRepository } from './repositories/tc.repository.ts';
import { TCResolver } from './tc.resolver.ts';
import { TCIssuanceWorkerService } from './workflows/tc-issuance.worker.ts';

@Module({
  imports: [ComplianceExportModule, FilesModule, PdfModule, TemporalClientModule],
  providers: [
    { provide: TcRepository, useClass: TcDrizzleRepository },
    { provide: CertificateRepository, useClass: CertificateDrizzleRepository },
    {
      provide: WorkflowFileStore,
      inject: [DRIZZLE_DB, StorageClient],
      useFactory: (db: DrizzleDB, storage: StorageClient) => new WorkflowFileStore(db, storage),
    },
    CertificatePdfService,
    CertificateService,
    CertificateTemplateService,
    TcPdfResolver,
    CertificatePdfResolver,
    TCResolver,
    CertificateResolver,
    CertificateTemplateResolver,
    ComplianceExportResolver,
    TCIssuanceWorkerService,
  ],
  exports: [CertificateService],
})
export class CertificateModule {}

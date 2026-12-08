import { Module } from '@nestjs/common';
import { TemporalClientModule } from '@roviq/temporal';
import { FilesModule } from '../../files/files.module.ts';
import { ComplianceExportService } from './compliance-export.service.ts';
import { ExportReportFileResolver } from './export-report-file.resolver.ts';
import { ExportReportDrizzleRepository } from './repositories/export-report.drizzle-repository.ts';
import { ExportReportRepository } from './repositories/export-report.repository.ts';
import { ComplianceExportWorkerService } from './workflows/compliance-export.worker.ts';

/** Compliance exports for both portals: the service, its repository, the worker and the file field. */
@Module({
  imports: [FilesModule, TemporalClientModule],
  providers: [
    { provide: ExportReportRepository, useClass: ExportReportDrizzleRepository },
    ComplianceExportService,
    ExportReportFileResolver,
    ComplianceExportWorkerService,
  ],
  exports: [ComplianceExportService],
})
export class ComplianceExportModule {}

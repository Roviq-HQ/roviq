import { Module } from '@nestjs/common';
import { ComplianceExportModule } from '../../institute/certificate/compliance-export.module.ts';
import { AdminComplianceExportResolver } from './admin-compliance-export.resolver.ts';

@Module({
  imports: [ComplianceExportModule],
  providers: [AdminComplianceExportResolver],
})
export class AdminComplianceExportModule {}

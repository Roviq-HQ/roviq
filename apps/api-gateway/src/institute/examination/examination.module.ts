import { Module } from '@nestjs/common';
import { EntitlementModule } from '@roviq/entitlements';
import { ExaminationResolver } from './examination.resolver.ts';
import { ExaminationService } from './examination.service.ts';
import { ExaminationConfigService } from './examination-config.service.ts';
import { ExaminationDatesheetPdfService } from './examination-datesheet-pdf.service.ts';
import { ExaminationGradingService } from './examination-grading.service.ts';
import { ExaminationMarksService } from './examination-marks.service.ts';
import { ReportCardResolver } from './report-card.resolver.ts';
import { ReportCardService } from './report-card.service.ts';
import { ReportCardGenerationService } from './report-card-generation.service.ts';
import { ReportCardPdfService } from './report-card-pdf.service.ts';
import { ExaminationRepositoryModule } from './repositories/examination-repository.module.ts';

@Module({
  imports: [ExaminationRepositoryModule, EntitlementModule],
  providers: [
    ExaminationGradingService,
    ExaminationConfigService,
    ExaminationService,
    ExaminationDatesheetPdfService,
    ExaminationMarksService,
    ReportCardGenerationService,
    ReportCardService,
    ReportCardPdfService,
    ExaminationResolver,
    ReportCardResolver,
  ],
  exports: [
    ExaminationService,
    ExaminationMarksService,
    ExaminationConfigService,
    ReportCardService,
  ],
})
export class ExaminationModule {}

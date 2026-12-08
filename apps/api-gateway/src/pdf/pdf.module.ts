import { Module } from '@nestjs/common';
import { PdfService } from './pdf.service.ts';

@Module({
  providers: [PdfService],
  exports: [PdfService],
})
export class PdfModule {}

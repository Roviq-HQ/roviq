import { Module } from '@nestjs/common';
import { DataErasureWorkerService } from './workflows/data-erasure.worker';

@Module({ providers: [DataErasureWorkerService] })
export class DataErasureModule {}

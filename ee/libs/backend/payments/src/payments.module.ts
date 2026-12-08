import { Module } from '@nestjs/common';
import { CryptoService } from './crypto/crypto.service.ts';
import { PaymentGatewayFactory } from './factory/payment-gateway.factory.ts';
import { PaymentGatewayConfigDrizzleRepository } from './repositories/payment-gateway-config.drizzle-repository.ts';
import { PaymentGatewayConfigRepository } from './repositories/payment-gateway-config.repository.ts';

@Module({
  providers: [
    {
      provide: PaymentGatewayConfigRepository,
      useClass: PaymentGatewayConfigDrizzleRepository,
    },
    CryptoService,
    PaymentGatewayFactory,
  ],
  exports: [PaymentGatewayFactory, CryptoService],
})
export class PaymentsModule {}

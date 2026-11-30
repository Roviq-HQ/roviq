import type { ConfigService } from '@nestjs/config';

/** Only configuration switches execution on: no request, setting or database row can. */
export function erasureExecutionEnabled(config: ConfigService): boolean {
  return config.get<string>('DATA_ERASURE_EXECUTION') === 'enabled';
}

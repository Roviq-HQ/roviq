import { Logger } from '@nestjs/common';

// Specs that assert a log line spy on Logger.prototype; the spy still records.
Logger.overrideLogger(false);

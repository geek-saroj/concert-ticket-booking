import { Logger } from '@nestjs/common';

// Unit tests exercise failure paths that log warnings; keep the test output readable.
Logger.overrideLogger(false);

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { ENV, type Env, loadEnvFile } from './config/env.js';

loadEnvFile();

const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
configureApp(app);
// SIGTERM/SIGINT: stop accepting requests, drain in-flight ones, then close the pool.
app.enableShutdownHooks();

const { PORT } = app.get<Env>(ENV);
await app.listen(PORT, '0.0.0.0');

import 'reflect-metadata';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

export const appOptions = {
  logger: process.env.NODE_ENV === 'test' ? (false as const) : (['error', 'warn', 'log'] as ('error' | 'warn' | 'log')[]),
};

/** Shared setup for the server (main.ts) and the tests. */
export function configureApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api');
  app.enableCors({ origin: process.env.CORS_ORIGIN?.split(',') ?? true });

  // Docker/Render only: serve the built web app from the same service. On Vercel the web app is its own project.
  const webDist = process.env.WEB_DIST ? resolve(process.env.WEB_DIST) : null;
  if (webDist && existsSync(join(webDist, 'index.html'))) {
    app.useStaticAssets(webDist, { index: false, maxAge: '1h' });
    app.use((req: any, res: any, next: any) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      res.sendFile(join(webDist, 'index.html'));
    });
  }
  return app;
}

/** Builds the app without starting it (used by the tests). */
export async function createApp() {
  return configureApp(await NestFactory.create<NestExpressApplication>(AppModule, appOptions));
}

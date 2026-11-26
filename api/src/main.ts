// Server entry point. Vercel finds this file (src/main.ts) and runs it as a single function;
// Docker and `npm start` run it as a normal Node server.
// Vercel only accepts it as the entry point if it imports NestJS itself, so NestFactory is used here.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { appOptions, configureApp } from './create-app';
import { DbService } from './db/db.service';

async function bootstrap() {
  const app = configureApp(await NestFactory.create<NestExpressApplication>(AppModule, appOptions));
  // Migrations are idempotent and guarded by a database lock, so it is safe for
  // every new instance to check them. When nothing is pending this is one quick query.
  if (process.env.MIGRATE_ON_START !== 'false') {
    const applied = await app.get(DbService).migrate();
    if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);
  }
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

bootstrap();

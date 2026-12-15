import 'reflect-metadata';
import './load-dotenv';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { getEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // X-Forwarded-For n'est cru que s'il vient d'un proxy déclaré.
  app.set('trust proxy', env.TRUSTED_PROXIES);
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({
    origin: env.CORS_ORIGINS === '*' ? false : env.CORS_ORIGINS.split(','),
    credentials: true,
    exposedHeaders: ['Retry-After'],
  });
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Broken Website Detector API')
    .setDescription('API multi-tenant de surveillance des sites web.')
    .setVersion('1.0')
    .addCookieAuth('monitor_session', { type: 'apiKey', in: 'cookie' }, 'session')
    .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'webhook')
    .build();
  const openApi = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, openApi, { jsonDocumentUrl: 'docs-json' });
  await app.listen(env.PORT, '0.0.0.0');
  Logger.log(`API en écoute sur le port ${env.PORT}`, 'Bootstrap');
}

void bootstrap();

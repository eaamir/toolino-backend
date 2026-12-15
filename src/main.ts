import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { CorsOptions } from 'cors';

import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.use(cookieParser());

  const configService = app.get(ConfigService);

  const frontendUrls = [
    configService.getOrThrow<string>('FRONTEND_URL'),
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://toolino-02.vercel.app',
    'https://toolinoo.ir',
    'https://www.toolinoo.ir',
  ];

  const port = Number(configService.get<string>('PORT') || 4000);

  app.setGlobalPrefix('api');

  const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
      if (!origin || frontendUrls.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    exposedHeaders: ['X-Original-Size', 'X-Compressed-Size'],
  };

  app.enableCors(corsOptions);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Toolino API')
    .setDescription('Toolino Backend API Documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  SwaggerModule.setup('api/docs', app, document);

  await app.listen(port, '0.0.0.0');

  console.log(`Toolino API listening on port ${port}`);
}

void bootstrap();

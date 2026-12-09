import {
  BadRequestException,
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
  Body,
  StreamableFile,
  Res,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { PdfService, CompressionLevel } from './pdf.service.js';

import { Throttle } from '@nestjs/throttler';

type UploadedPdf = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

@ApiTags('PDF')
@Controller('pdf')
export class PdfController {
  constructor(private readonly pdfService: PdfService) {}

  @Throttle({
    default: {
      limit: 3,
      ttl: 60_000,
    },
  })
  @Post('compress')
  @ApiOperation({ summary: 'Compress a PDF file' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        level: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
        },
      },
      required: ['file', 'level'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 50 * 1024 * 1024,
      },
    }),
  )
  async compress(
    @UploadedFile() file: UploadedPdf,
    @Body('level') level: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!file) {
      throw new BadRequestException('لطفاً یک فایل PDF انتخاب کنید.');
    }

    const validLevels: CompressionLevel[] = ['low', 'medium', 'high'];

    if (!validLevels.includes(level as CompressionLevel)) {
      throw new BadRequestException('سطح فشرده‌سازی نامعتبر است.');
    }

    const result = await this.pdfService.compress(
      file.buffer,
      level as CompressionLevel,
    );

    response.setHeader('X-Original-Size', String(result.originalSize));

    response.setHeader('X-Compressed-Size', String(result.compressedSize));

    return new StreamableFile(result.buffer, {
      type: 'application/pdf',
      disposition: 'attachment; filename="compressed.pdf"',
      length: result.compressedSize,
    });
  }
}

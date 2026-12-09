import {
  Injectable,
  InternalServerErrorException,
  BadRequestException,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdir,
  readFile,
  unlink,
  writeFile,
  readdir,
  stat,
} from 'node:fs/promises';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);

export type CompressionLevel = 'low' | 'medium' | 'high';

@Injectable()
export class PdfService implements OnModuleInit, OnModuleDestroy {
  private readonly pdfDirectory = join(process.cwd(), 'tmp', 'pdf');

  private readonly compressionSettings: Record<CompressionLevel, string> = {
    low: '/printer',
    medium: '/ebook',
    high: '/screen',
  };

  private readonly staleFileAge = 60 * 60 * 1000;
  private cleanupInterval?: ReturnType<typeof setInterval>;

  async onModuleInit() {
    await this.cleanupStaleFiles();

    this.cleanupInterval = setInterval(
      () => {
        void this.cleanupStaleFiles();
      },
      15 * 60 * 1000,
    );
  }

  onModuleDestroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
  }

  async compress(
    fileBuffer: Buffer,
    level: CompressionLevel,
  ): Promise<{
    buffer: Buffer;
    originalSize: number;
    compressedSize: number;
  }> {
    if (!fileBuffer || fileBuffer.length === 0) {
      throw new BadRequestException('فایل PDF خالی است.');
    }

    if (!fileBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new BadRequestException('فایل انتخاب‌شده PDF معتبر نیست.');
    }

    if (!this.compressionSettings[level]) {
      throw new BadRequestException('سطح فشرده‌سازی نامعتبر است.');
    }

    const id = randomUUID();

    const inputFilename = `${id}-input.pdf`;
    const outputFilename = `${id}-output.pdf`;

    const inputPath = join(this.pdfDirectory, inputFilename);
    const outputPath = join(this.pdfDirectory, outputFilename);

    const dockerInputPath = `/work/${inputFilename}`;
    const dockerOutputPath = `/work/${outputFilename}`;

    try {
      await mkdir(this.pdfDirectory, { recursive: true });

      await writeFile(inputPath, fileBuffer);

      // بررسی فعال بودن کانتینر Ghostscript
      await execFileAsync(
        'docker',
        ['inspect', '--format={{.State.Running}}', 'toolino-ghostscript'],
        {
          timeout: 10_000,
          maxBuffer: 10 * 1024 * 1024,
        },
      ).then(({ stdout }) => {
        if (stdout.trim() !== 'true') {
          throw new Error('Ghostscript container is not running.');
        }
      });

      // اعتبارسنجی ساختار واقعی PDF
      try {
        await execFileAsync(
          'docker',
          [
            'exec',
            'toolino-ghostscript',
            'gs',
            '-dSAFER',
            '-dPDFSTOPONERROR',
            '-sDEVICE=nullpage',
            '-dBATCH',
            '-dNOPAUSE',
            '-dQUIET',
            dockerInputPath,
          ],
          {
            timeout: 30_000,
            maxBuffer: 10 * 1024 * 1024,
          },
        );
      } catch (error) {
        const processError = error as NodeJS.ErrnoException & {
          code?: number | string;
          killed?: boolean;
          signal?: string;
        };

        // خطاهای زیرساختی نباید به خطای PDF تبدیل شوند.
        if (
          processError.code === 'ENOENT' ||
          processError.killed ||
          processError.signal
        ) {
          throw error;
        }

        // خروج غیرصفر Ghostscript در مرحله اعتبارسنجی
        if (typeof processError.code === 'number') {
          throw new BadRequestException(
            'ساختار فایل PDF معتبر نیست یا فایل آسیب‌دیده است.',
          );
        }

        throw error;
      }

      // فشرده‌سازی PDF
      await execFileAsync(
        'docker',
        [
          'exec',
          'toolino-ghostscript',
          'gs',
          '-sDEVICE=pdfwrite',
          '-dCompatibilityLevel=1.5',
          '-dNOPAUSE',
          '-dQUIET',
          '-dBATCH',
          `-dPDFSETTINGS=${this.compressionSettings[level]}`,
          `-sOutputFile=${dockerOutputPath}`,
          dockerInputPath,
        ],
        {
          timeout: 120_000,
          maxBuffer: 10 * 1024 * 1024,
        },
      );

      const compressedBuffer = await readFile(outputPath);

      if (
        compressedBuffer.length === 0 ||
        !compressedBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))
      ) {
        throw new InternalServerErrorException('فایل خروجی PDF معتبر نیست.');
      }

      return {
        buffer: compressedBuffer,
        originalSize: fileBuffer.length,
        compressedSize: compressedBuffer.length,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }

      throw new InternalServerErrorException('فشرده‌سازی PDF با خطا مواجه شد.');
    } finally {
      await Promise.all([
        unlink(inputPath).catch(() => undefined),
        unlink(outputPath).catch(() => undefined),
      ]);
    }
  }

  private async cleanupStaleFiles(): Promise<void> {
    try {
      await mkdir(this.pdfDirectory, { recursive: true });

      const files = await readdir(this.pdfDirectory, {
        withFileTypes: true,
      });

      const cutoffTime = Date.now() - this.staleFileAge;

      await Promise.all(
        files
          .filter((file) => file.isFile())
          .map(async (file) => {
            const filePath = join(this.pdfDirectory, file.name);

            try {
              const fileStats = await stat(filePath);

              if (fileStats.mtimeMs < cutoffTime) {
                await unlink(filePath);
              }
            } catch {
              // خطای یک فایل نباید پاک‌سازی بقیه را متوقف کند.
            }
          }),
      );
    } catch {
      // خطای پاک‌سازی نباید باعث توقف بک‌اند شود.
    }
  }
}

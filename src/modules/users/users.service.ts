import { Injectable, ConflictException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import * as bcrypt from 'bcrypt';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getUsersCount() {
    const totalUsers = await this.prisma.user.count();

    return { totalUsers };
  }

  async register(dto: CreateUserDto) {
    // بررسی ایمیل تکراری
    const existingUser = await this.prisma.user.findUnique({
      where: {
        email: dto.email,
      },
    });

    if (existingUser) {
      throw new ConflictException('این ایمیل قبلاً ثبت شده است');
    }

    // هش کردن رمز عبور
    const passwordHash = await bcrypt.hash(dto.password, 12);

    // ذخیره کاربر در دیتابیس
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
      },
      select: {
        id: true,
        email: true,
        createdAt: true,
      },
    });

    return {
      message: 'ثبت‌نام با موفقیت انجام شد',
      user,
    };
  }
}

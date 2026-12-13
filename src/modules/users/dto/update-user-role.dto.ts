import { IsIn } from 'class-validator';

export class UpdateUserRoleDto {
  @IsIn(['USER', 'ADMIN'], {
    message: 'نقش کاربر باید USER یا ADMIN باشد.',
  })
  role: 'USER' | 'ADMIN';
}

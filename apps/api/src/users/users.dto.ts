import { Transform } from 'class-transformer';
import { LoginDto } from '../auth/auth.dto';
import { usernamePattern } from '../auth/password';
import { IsArray, IsOptional, IsString, IsUUID, Length, Matches, MinLength, ValidateIf } from 'class-validator';

export class CreateRoleDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsArray()
  @IsString({ each: true })
  permissionKeys: string[] = [];
}

export class UpdateRolePermissionsDto {
  @IsArray()
  @IsString({ each: true })
  permissionKeys: string[] = [];
}

export class AssignUserRoleDto {
  @IsOptional()
  @IsUUID()
  roleId?: string | null;
}

export class SaveUserDto extends LoginDto {
  @Length(12, 128)
  declare password: string;
}

export class EditUserDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Matches(usernamePattern)
  username!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(12, 128)
  password?: string;
}

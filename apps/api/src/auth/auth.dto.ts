import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import { usernamePattern } from './password';

export class LoginDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Matches(usernamePattern)
  username!: string;

  @IsString()
  @Length(1, 128)
  password!: string;
}

import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, MaxLength } from 'class-validator';

export class AddNotificationEmailDto {
  @ApiProperty({ format: 'email', maxLength: 320 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'L’adresse courriel n’est pas valide.' })
  @MaxLength(320)
  email!: string;
}

export class UpdateNotificationEmailDto {
  @ApiProperty()
  @IsBoolean({ message: 'isActive doit être vrai ou faux.' })
  isActive!: boolean;
}

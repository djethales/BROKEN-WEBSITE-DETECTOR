import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ConfirmOrganizationDto {
  @ApiProperty({
    description:
      'Organisation affichée à l’écran. La demande est refusée si la session porte sur une autre.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  organizationId!: string;
}

export class ConfirmWithPasswordDto extends ConfirmOrganizationDto {
  @ApiProperty({ format: 'password', description: 'Mot de passe de l’utilisateur connecté' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

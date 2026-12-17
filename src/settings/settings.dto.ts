import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

export class UpdateSettingsDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string', nullable: true },
    example: { MAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.exemple.fr' },
    description: 'Réglages à modifier. null revient à la valeur du fichier de configuration.',
  })
  @IsObject({ message: 'Aucun réglage reçu.' })
  values!: Record<string, unknown>;
}

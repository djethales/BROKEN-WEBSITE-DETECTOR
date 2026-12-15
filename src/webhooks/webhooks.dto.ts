import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { MAX_STORED_CYCLES } from './notification-cycle';

export class CreateWebhookTokenDto {
  @ApiProperty({ example: 'Tableau de bord interne', maxLength: 80 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Donnez un nom au jeton.' })
  @Length(1, 80, { message: 'Le nom du jeton doit contenir entre 1 et 80 caractères.' })
  name!: string;
}

export class WebhookNotificationsDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_STORED_CYCLES,
    default: 1,
    description: 'Nombre de cycles terminés à renvoyer, du plus récent au plus ancien.',
  })
  @IsOptional()
  @IsInt({ message: 'limit doit être un nombre entier.' })
  @Min(1, { message: 'limit doit être au moins 1.' })
  @Max(MAX_STORED_CYCLES, { message: `limit ne peut pas dépasser ${MAX_STORED_CYCLES}.` })
  limit?: number;
}

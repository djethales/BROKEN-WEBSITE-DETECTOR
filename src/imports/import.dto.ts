import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SITE_URL_MAX_LENGTH } from '../sites/site-url.validation';

// Un formulaire multipart n'envoie que du texte ; une valeur vide vaut « non renseignée ».
const FormNumber = () =>
  Transform(({ value }: { value: unknown }) =>
    value === '' || value === undefined ? undefined : Number(value),
  );
const FormBoolean = () =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value === '' ? undefined : value,
  );
const EmptyAsUndefined = () =>
  Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value));

export class FilePreviewDto {
  @ApiPropertyOptional({ description: 'Feuille Excel ; par défaut la première non vide.' })
  @EmptyAsUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  sheet?: string;

  @ApiPropertyOptional({ description: 'La première ligne contient les titres ; détecté si absent.' })
  @FormBoolean()
  @IsOptional()
  @IsBoolean()
  hasHeader?: boolean;
}

export class FileImportDto extends FilePreviewDto {
  @ApiProperty({ description: 'Index (à partir de 0) de la colonne des adresses.' })
  @FormNumber()
  @IsInt({ message: 'Choisissez la colonne qui contient les adresses.' })
  @Min(0)
  @Max(16383)
  urlColumn!: number;

  @ApiPropertyOptional({ description: 'Colonne du nom ; sinon, le nom de domaine est utilisé.' })
  @FormNumber()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(16383)
  nameColumn?: number;

  @ApiPropertyOptional()
  @FormNumber()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(16383)
  clientNameColumn?: number;

  @ApiPropertyOptional({ description: 'true vérifie les adresses sans créer de site.' })
  @FormBoolean()
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class RuleImportDto {
  @ApiPropertyOptional({ description: 'Feuille Excel ; par défaut la première non vide.' })
  @EmptyAsUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  sheet?: string;

  @ApiPropertyOptional({
    description: 'true met à jour les règles de même identifiant ; sinon elles sont ignorées.',
  })
  @FormBoolean()
  @IsOptional()
  @IsBoolean()
  updateExisting?: boolean;

  @ApiPropertyOptional({ description: 'true vérifie le fichier sans rien enregistrer.' })
  @FormBoolean()
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class ApiPreviewDto {
  @ApiProperty({ example: 'https://api.exemple.fr/sites' })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { message: 'L’adresse de l’API doit être une URL valide commençant par http:// ou https://.' },
  )
  @MaxLength(SITE_URL_MAX_LENGTH)
  url!: string;

  @ApiPropertyOptional({ example: 'Authorization', description: 'En-tête d’authentification.' })
  @EmptyAsUndefined()
  @IsOptional()
  @Matches(/^(authorization|x-[a-z0-9-]{1,60}|api-?key)$/i, {
    message: 'L’en-tête doit être Authorization, Api-Key ou commencer par X-.',
  })
  headerName?: string;

  @ApiPropertyOptional({ description: 'Valeur de l’en-tête. Jamais enregistrée.' })
  @EmptyAsUndefined()
  @IsOptional()
  @Length(1, 4096)
  @Matches(/^[\x20-\x7e]+$/, {
    message: 'La valeur de l’en-tête contient des caractères non autorisés.',
  })
  headerValue?: string;
}

export class ApiImportDto extends ApiPreviewDto {
  @ApiProperty({ example: 'data.sites', description: 'Chemin de la liste ; $ pour la racine.' })
  @Length(1, 500, { message: 'Indiquez le chemin de la liste dans la réponse.' })
  rootPath!: string;

  @ApiProperty({ example: 'url', description: 'Propriété de l’adresse ; $ pour l’élément.' })
  @Length(1, 500, { message: 'Indiquez la propriété qui contient l’adresse.' })
  urlProperty!: string;

  @ApiPropertyOptional({ example: 'name' })
  @EmptyAsUndefined()
  @IsOptional()
  @Length(1, 500)
  nameProperty?: string;

  @ApiPropertyOptional({ example: 'client.name' })
  @EmptyAsUndefined()
  @IsOptional()
  @Length(1, 500)
  clientNameProperty?: string;

  @ApiPropertyOptional({ description: 'true vérifie les adresses sans créer de site.' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

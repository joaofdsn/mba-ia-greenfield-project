import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Min,
} from 'class-validator';

export class InitiateUploadDto {
  /** Original file name, e.g. `aula.mp4`. Its base name becomes the default title. */
  @IsString()
  @Length(1, 255)
  fileName: string;

  /** File size in bytes; the server rejects sizes above its configured limit (413). */
  @IsInt()
  @Min(1)
  fileSize: number;

  /** MIME type: video/mp4, video/quicktime, video/webm or video/x-matroska (else 415). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  contentType: string;

  /** Optional title; defaults to the file name without extension. */
  @IsOptional()
  @IsString()
  @Length(1, 100)
  title?: string;
}

import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/** S3 multipart limit: part numbers go from 1 to 10,000. */
const MAX_PART_NUMBER = 10000;

export class CompletedPartDto {
  /** 1-based part number. */
  @IsInt()
  @Min(1)
  @Max(MAX_PART_NUMBER)
  partNumber: number;

  /** ETag header returned by the storage for this part's PUT. */
  @IsString()
  @IsNotEmpty()
  etag: string;
}

export class CompleteUploadDto {
  /** Every uploaded part, each part number exactly once. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((part: CompletedPartDto) => part.partNumber, {
    message: 'parts must not repeat a partNumber',
  })
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts: CompletedPartDto[];
}

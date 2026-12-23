import { Matches } from 'class-validator';
import { VIDEO_SLUG } from '../videos.constants';

export class VideoSlugParamDto {
  /** Public video identifier: 11 base62 characters. */
  @Matches(VIDEO_SLUG.PATTERN, {
    message: 'slug must be 11 characters [0-9A-Za-z]',
  })
  slug: string;
}

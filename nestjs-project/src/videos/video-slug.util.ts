import { randomInt } from 'node:crypto';
import { VIDEO_SLUG } from './videos.constants';

/** Public, unguessable video identifier: 11 base62 chars (~65 bits). */
export function generateVideoSlug(): string {
  let slug = '';
  for (let i = 0; i < VIDEO_SLUG.LENGTH; i++) {
    slug += VIDEO_SLUG.ALPHABET[randomInt(VIDEO_SLUG.ALPHABET.length)];
  }
  return slug;
}

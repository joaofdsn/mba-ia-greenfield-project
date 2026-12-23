import { thumbnailTimestamp } from './thumbnail.service';

describe('thumbnailTimestamp', () => {
  it('should pick 10% of the duration', () => {
    expect(thumbnailTimestamp(4)).toBe(0.4);
    expect(thumbnailTimestamp(600)).toBe(60);
  });

  it('should never go past the last full second of a short clip', () => {
    expect(thumbnailTimestamp(1.5)).toBe(0.15);
    expect(thumbnailTimestamp(0.5)).toBe(0);
  });

  it('should fall back to 0 when the duration is unknown or not positive', () => {
    expect(thumbnailTimestamp(null)).toBe(0);
    expect(thumbnailTimestamp(0)).toBe(0);
    expect(thumbnailTimestamp(-3)).toBe(0);
  });

  it('should round to milliseconds', () => {
    expect(thumbnailTimestamp(4.0444)).toBe(0.404);
  });
});

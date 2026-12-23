import { generateVideoSlug } from './video-slug.util';

describe('generateVideoSlug', () => {
  it('should produce 11 base62 characters', () => {
    expect(generateVideoSlug()).toMatch(/^[0-9A-Za-z]{11}$/);
  });

  it('should produce distinct values across many calls', () => {
    const slugs = new Set(Array.from({ length: 1000 }, generateVideoSlug));

    expect(slugs.size).toBe(1000);
  });

  it('should use the whole base62 alphabet over many calls', () => {
    const chars = new Set(
      Array.from({ length: 2000 }, generateVideoSlug).join(''),
    );

    expect(chars.size).toBe(62);
  });
});

import type { ValueTransformer } from 'typeorm';

/**
 * The `pg` driver returns `bigint` and `numeric` columns as strings to avoid
 * precision loss. Video sizes (≤ 10 GiB) and durations fit safely in a JS
 * number, so they are exposed as `number`.
 */
export const numericColumnTransformer: ValueTransformer = {
  to: (value: number | null | undefined): number | null | undefined => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

import { z } from "zod";

/**
 * Version-tracked dynamic Zod schema wrapper.
 *
 * Unlike `z.lazy(getter)` — which in Zod v4 memoizes `getter()` on the first `.parse()` call and
 * permanently retains the first returned schema — `createDynamicSchema` rebuilds when `getVersion()`
 * increments and immediately drops its cached schema reference when `onInvalidate` fires so unloaded
 * plugin closures are 100% garbage-collectible.
 */
export function createDynamicSchema<T>(
  getVersion: () => number,
  build: () => z.ZodType<T>,
  registerInvalidator?: (clear: () => void) => void,
): z.ZodType<T> {
  let cachedVersion = -1;
  let cached: z.ZodType<T> | null = null;
  if (registerInvalidator != null) {
    registerInvalidator(() => {
      cached = null;
      cachedVersion = -1;
    });
  }
  return z.unknown().transform((val, ctx): T => {
    const v = getVersion();
    if (cached == null || cachedVersion !== v) {
      cached = build();
      cachedVersion = v;
    }
    const parsed = cached.safeParse(val);
    if (!parsed.success) {
      const res = cached._zod.run({ value: val, issues: [] }, {});
      if (!(res instanceof Promise) && res.issues.length > 0) {
        ctx.issues.push(...res.issues);
      }
      return z.NEVER;
    }
    return parsed.data;
  });
}

/**
 * Resolves with the first non-null value from an array of promises,
 * or null if every promise resolves to null (or rejects).
 *
 * Unlike `Promise.any`, this does NOT throw when all promises settle without
 * a hit — it returns null. This avoids AggregateError overhead and matches
 * the project's "Result, not exception" philosophy.
 */
export async function raceFirstSuccess<T>(promises: Promise<T | null>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let pending = promises.length;
    if (pending === 0) {
      resolve(null);
      return;
    }
    for (const p of promises) {
      p.then((val) => {
        if (val != null) {
          resolve(val);
          return;
        }
        if (--pending === 0) resolve(null);
      }).catch(() => {
        if (--pending === 0) resolve(null);
      });
    }
  });
}

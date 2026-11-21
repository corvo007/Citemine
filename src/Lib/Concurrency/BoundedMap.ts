/**
 * LRU map with a max-size cap. Evicts least-recently-used entries when full.
 * Both set() and get() count as "use" (refresh insertion order).
 */
export class BoundedMap<K, V> {
  private map = new Map<K, V>();
  constructor(private readonly maxSize: number) {}

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.maxSize) {
      const { value: k, done } = this.map.keys().next();
      if (done !== true) this.map.delete(k);
    }
  }

  get(key: K): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }

  get size(): number {
    return this.map.size;
  }
}

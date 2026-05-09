/**
 * Map with a max-size cap. Evicts oldest entries (insertion order) when full.
 */
export class BoundedMap<K, V> {
  private map = new Map<K, V>();
  constructor(private readonly maxSize: number) {}

  set(key: K, value: V): void {
    this.map.set(key, value);
    if (this.map.size > this.maxSize) {
      const iter = this.map.keys();
      const excess = this.map.size - this.maxSize;
      for (let i = 0; i < excess; i++) {
        const { value: k, done } = iter.next();
        if (done) break;
        this.map.delete(k);
      }
    }
  }

  get(key: K): V | undefined {
    return this.map.get(key);
  }

  get size(): number {
    return this.map.size;
  }
}

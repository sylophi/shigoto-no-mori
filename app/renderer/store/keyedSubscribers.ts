// Prunes an emptied bucket so short-lived keys don't leak empty Sets.
export class KeyedSubscribers<K, P = void> {
  private buckets = new Map<K, Set<(payload: P) => void>>();

  subscribe(key: K, cb: (payload: P) => void): () => void {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new Set();
      this.buckets.set(key, bucket);
    }
    bucket.add(cb);
    return () => {
      const current = this.buckets.get(key);
      if (!current) return;
      current.delete(cb);
      if (current.size === 0) this.buckets.delete(key);
    };
  }

  notify(key: K, payload: P): void {
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    for (const cb of bucket) cb(payload);
  }
}

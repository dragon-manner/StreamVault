/** Answers kept in this server's memory for a while; past `max`, the ones kept longest go first. */
export class TtlCache<V> {
  private readonly map = new Map<string, { until: number; value: V }>()
  constructor(
    private readonly ttlMs: number,
    private readonly max = 2000
  ) {}
  get(key: string): V | undefined {
    const hit = this.map.get(key)
    if (!hit) return undefined
    if (Date.now() > hit.until) {
      this.map.delete(key)
      return undefined
    }
    return hit.value
  }
  set(key: string, value: V): void {
    this.map.delete(key)
    this.map.set(key, { until: Date.now() + this.ttlMs, value })
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
  }
  delete(key: string): void {
    this.map.delete(key)
  }
  clear(): void {
    this.map.clear()
  }
}

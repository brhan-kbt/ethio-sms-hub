/** One issued code. Only a hash of the code is stored. */
export interface OtpRecord {
  id: string;
  /** Normalized phone (2519XXXXXXXX). */
  phone: string;
  /** What the code is for: "login", "password_reset", … */
  purpose: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  createdAt: Date;
  usedAt: Date | null;
}

/**
 * Storage for OtpManager. Implement it over your database table; MemoryOtpStore
 * is for tests and single-process apps.
 */
export interface OtpStore {
  create(record: OtpRecord): Promise<void>;
  /** Newest record for phone + purpose that is not used, or null. */
  findLatest(phone: string, purpose: string): Promise<OtpRecord | null>;
  /**
   * Add one attempt and return the new count. Must be atomic, e.g.
   * `UPDATE … SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts`.
   */
  incrementAttempts(id: string): Promise<number>;
  /**
   * Mark the code used. Return false when it was already used (e.g.
   * `UPDATE … SET used_at = $2 WHERE id = $1 AND used_at IS NULL` changed no row)
   * so a code cannot be accepted twice by parallel requests.
   */
  markUsed(id: string, at: Date): Promise<void | boolean>;
  /** Remove (or invalidate) every unused record for phone + purpose. */
  invalidate(phone: string, purpose: string): Promise<void>;
}

export class MemoryOtpStore implements OtpStore {
  private readonly records = new Map<string, OtpRecord>();
  /** phone|purpose → record ids, so lookups do not scan every record. */
  private readonly byKey = new Map<string, Set<string>>();
  private creates = 0;

  private key(phone: string, purpose: string): string {
    return `${phone}|${purpose}`;
  }

  async create(record: OtpRecord): Promise<void> {
    // Drop expired / used records now and then so memory stays bounded.
    if (++this.creates % 100 === 0) this.prune();
    this.records.set(record.id, { ...record });
    const k = this.key(record.phone, record.purpose);
    let ids = this.byKey.get(k);
    if (!ids) this.byKey.set(k, (ids = new Set()));
    ids.add(record.id);
  }

  async findLatest(phone: string, purpose: string): Promise<OtpRecord | null> {
    let latest: OtpRecord | null = null;
    for (const id of this.byKey.get(this.key(phone, purpose)) ?? []) {
      const r = this.records.get(id);
      if (r && !r.usedAt && (!latest || r.createdAt.getTime() >= latest.createdAt.getTime())) latest = r;
    }
    return latest ? { ...latest } : null;
  }

  async incrementAttempts(id: string): Promise<number> {
    const r = this.records.get(id);
    if (!r) return Number.MAX_SAFE_INTEGER; // gone: treat as exhausted
    r.attempts += 1;
    return r.attempts;
  }

  async markUsed(id: string, at: Date): Promise<boolean> {
    const r = this.records.get(id);
    if (!r || r.usedAt) return false;
    r.usedAt = at;
    return true;
  }

  async invalidate(phone: string, purpose: string): Promise<void> {
    const k = this.key(phone, purpose);
    for (const id of this.byKey.get(k) ?? []) {
      const r = this.records.get(id);
      if (r && !r.usedAt) this.remove(id);
    }
  }

  /** Drop expired and used records. Also runs automatically every 100 codes. */
  prune(now = new Date()): void {
    for (const [id, r] of this.records) {
      if (r.usedAt || r.expiresAt.getTime() <= now.getTime()) this.remove(id);
    }
  }

  private remove(id: string): void {
    const r = this.records.get(id);
    if (!r) return;
    this.records.delete(id);
    const k = this.key(r.phone, r.purpose);
    const ids = this.byKey.get(k);
    ids?.delete(id);
    if (ids && ids.size === 0) this.byKey.delete(k);
  }
}

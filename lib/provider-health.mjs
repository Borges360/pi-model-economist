import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export const COOLDOWN_MS = Object.freeze({ credit: 6 * 60 * 60_000, offline: 5 * 60_000, missing: 24 * 60 * 60_000 });

/**
 * Providers that cannot serve right now: no credit, or a local server that is down; and
 * single models (`provider/id`) the provider says do not exist.
 * Kept for every project in one small file, so a new session does not have to fail
 * again to learn it. A success, a reset or the cooldown puts the provider back.
 */
export class ProviderHealth {
  constructor(file, { now = Date.now, cooldown = COOLDOWN_MS } = {}) {
    this.file = file;
    this.now = now;
    this.cooldown = cooldown;
    this.rows = {};
    this.queue = Promise.resolve();
  }
  /** Read the file again: another open session may have learned something. */
  async load() {
    await this.queue;
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'));
      this.rows = Object.fromEntries(
        Object.entries(parsed && typeof parsed === 'object' ? parsed : {}).filter(
          ([, row]) => Object.hasOwn(this.cooldown, row?.reason) && Number.isFinite(row.at),
        ),
      );
    } catch {
      this.rows = {}; // missing or damaged: nothing is known to be down
    }
    return this;
  }
  /** `'credit' | 'offline' | 'missing' | null` for a provider or a `provider/id`. */
  reason(provider) {
    const row = Object.hasOwn(this.rows, provider) ? this.rows[provider] : null;
    if (!row) return null;
    const age = this.now() - row.at;
    return age >= 0 && age < this.cooldown[row.reason] ? row.reason : null;
  }
  blocked() {
    return Object.keys(this.rows)
      .map((provider) => ({
        provider,
        reason: this.reason(provider),
        until: this.rows[provider].at + this.cooldown[this.rows[provider].reason],
      }))
      .filter((row) => row.reason);
  }
  async block(provider, reason) {
    if (!provider || !Object.hasOwn(this.cooldown, reason)) return false;
    await this.load();
    const fresh = this.reason(provider) !== reason;
    this.rows[provider] = { reason, at: this.now() };
    await this.save();
    return fresh;
  }
  async clear(provider = null) {
    if (provider === null) this.rows = {};
    else if (!Object.hasOwn(this.rows, provider)) return false;
    else delete this.rows[provider];
    await this.save();
    return true;
  }
  save() {
    const text = JSON.stringify(this.rows);
    this.queue = this.queue
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${process.pid}.tmp`;
        await writeFile(tmp, text, { mode: 0o600 });
        await rename(tmp, this.file);
      })
      .catch(() => {}); // the in-memory state still protects this session
    return this.queue;
  }
}

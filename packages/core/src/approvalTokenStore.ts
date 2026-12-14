// The record of the one time approval tokens a site's server has spent. The verifier takes a store so a site can
// bring its own, such as a unique row in the database its tools already use, shared by every instance of the site.
// The in memory store here is for tests and for a server that runs in one process: it takes each id synchronously,
// before its caller can await, so two writes asking for the same token cannot both spend it. An id is held until
// the token's expiry and then forgotten, so tokens that can no longer be used do not grow the map for ever.

/** The store a verifier spends a token's id in. `consume` must take an id once, even under concurrent calls. */
export interface ApprovalTokenStore {
  /** Takes `id` until `expiresAt` (epoch milliseconds); false if another call already took it. */
  consume(id: string, expiresAt: number): Promise<boolean>;
}

// setTimeout takes at most 2^31-1 milliseconds. An expiry further away is scheduled again when this one ends.
const MAX_DELAY = 2_147_483_647;

export interface MemoryApprovalTokenStoreOptions {
  /** The clock, overridable in tests so the store ages tokens by the same time the verifier does. */
  now?: () => number;
}

// A store for tests and a single server process. The map is set before the returned promise is read, so two
// concurrent calls for one id get one true and one false, and no other state is needed to make that atomic.
export class MemoryApprovalTokenStore implements ApprovalTokenStore {
  private readonly used = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly now: () => number;

  constructor(options: MemoryApprovalTokenStoreOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  consume(id: string, expiresAt: number): Promise<boolean> {
    if (this.used.has(id)) {
      return Promise.resolve(false);
    }
    this.used.set(id, expiresAt);
    this.schedule(id, expiresAt);
    return Promise.resolve(true);
  }

  /** The ids still held, so a test can see that expiry cleanup ran. */
  get size(): number {
    return this.used.size;
  }

  /** Drops ids whose tokens can no longer be used, whether or not their timer has fired. */
  prune(): void {
    const now = this.now();
    for (const [id, expiresAt] of this.used) {
      if (expiresAt <= now) {
        this.used.delete(id);
        const timer = this.timers.get(id);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.timers.delete(id);
        }
      }
    }
  }

  /** Forgets every id and timer, for a test's teardown or a server's shutdown. */
  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.used.clear();
  }

  private schedule(id: string, expiresAt: number): void {
    const previous = this.timers.get(id);
    if (previous !== undefined) {
      clearTimeout(previous);
    }
    const delay = Math.min(Math.max(expiresAt - this.now(), 0), MAX_DELAY);
    const timer = setTimeout(() => {
      this.timers.delete(id);
      const until = this.used.get(id);
      if (until === undefined) {
        return;
      }
      if (until <= this.now()) {
        this.used.delete(id);
        return;
      }
      this.schedule(id, until);
    }, delay);
    // A timer that only cleans up the map must not keep a test or a server process alive on its own.
    if (typeof timer === 'object' && 'unref' in timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    this.timers.set(id, timer);
  }
}

/**
 * The host's session lifecycle (design D10): a workspace session is served by
 * one host, a session attaches only while the opt-in setting is on, and a
 * session that ends — on request or unexpectedly — takes only itself with it.
 */

/** The two kinds the shipped runtime provides. */
export type HostKind = "worker" | "node";

/** One attached extension host, as its transport adapter exposes it. */
export interface HostSession {
  readonly id: string;
  readonly kind: HostKind;
  /** Ends the session; the adapter sends its own terminate message. */
  end(): void;
  /** Resolves once, with the reason the session ended; never rejects. */
  readonly ended: Promise<string>;
}

export type HostSessionFactory = (
  kind: HostKind,
) => HostSession | Promise<HostSession>;

export interface HostSessionsOptions {
  /** The opt-in setting, read at every start. */
  isEnabled: () => boolean;
  /** Attaches one session of `kind`. */
  create: HostSessionFactory;
  /** Reports why a session ended. */
  onEnded?: (session: HostSession, reason: string) => void;
}

export class HostSessions {
  private readonly sessions = new Map<string, HostSession>();
  private readonly options: HostSessionsOptions;

  constructor(options: HostSessionsOptions) {
    this.options = options;
  }

  /** The live sessions, in start order. */
  list(): readonly HostSession[] {
    return [...this.sessions.values()];
  }

  /**
   * Attaches one session of `kind`. Resolves null — attaching nothing, so no
   * worker and no socket — while the setting is off.
   */
  async start(kind: HostKind): Promise<HostSession | null> {
    if (!this.options.isEnabled()) return null;
    const session = await this.options.create(kind);
    this.sessions.set(session.id, session);
    void session.ended.then((reason) => this.forget(session, reason));
    return session;
  }

  /** Asks a live session to end; false when no such session is live. */
  end(id: string): boolean {
    const session = this.sessions.get(id);
    if (session === undefined) return false;
    session.end();
    return true;
  }

  private forget(session: HostSession, reason: string): void {
    // A session that ends after a same-id replacement took its key must not
    // evict the replacement.
    if (this.sessions.get(session.id) !== session) return;
    this.sessions.delete(session.id);
    this.options.onEnded?.(session, reason);
  }
}

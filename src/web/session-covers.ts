import type { SessionSummary } from "../lib/sessions.ts";

/** Draws and stores covers; the queue decides which sessions and when. */
export interface CoverPainter {
  /** Draw one session's cover and store it, rejecting if either step fails. */
  paint(session: SessionSummary): Promise<void>;
  /** Free whatever painting holds while there is nothing left to paint. */
  release(): void;
}

/**
 * Makes the missing covers of listed sessions in the background, one at a
 * time. Each session is tried once per page load: a PDF whose first page
 * cannot be drawn keeps its initial instead of being retried on every refresh.
 */
export class SessionCoverQueue {
  private waiting: SessionSummary[] = [];
  private readonly attempted = new Set<string>();
  private running = false;

  public constructor(
    private readonly painter: CoverPainter,
    private readonly onCoverSaved: (sessionId: string) => void,
  ) {}

  /** Queue the listed sessions that have no cover yet; sessions no longer listed are dropped. */
  public request(sessions: readonly SessionSummary[]): void {
    this.waiting = sessions.filter((session) => !session.hasCover && !this.attempted.has(session.id));
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let session = this.waiting.shift(); session; session = this.waiting.shift()) {
        this.attempted.add(session.id);
        try {
          await this.painter.paint(session);
        } catch {
          // A cover is decoration: the session keeps its initial and stays fully usable.
          continue;
        }
        this.onCoverSaved(session.id);
      }
    } finally {
      this.painter.release();
      this.running = false;
    }
  }
}

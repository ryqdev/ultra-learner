import { describe, expect, test } from "bun:test";

import type { SessionSummary } from "../src/lib/sessions.ts";
import { type CoverPainter, SessionCoverQueue } from "../src/web/session-covers.ts";

function session(id: string, hasCover = false): SessionSummary {
  return {
    id,
    filename: `${id}.pdf`,
    fileSize: 1_024,
    createdAt: "2026-12-21T00:00:00.000Z",
    ...(hasCover ? { hasCover } : {}),
  };
}

/** A painter whose paints finish only when the test says so. */
class ControlledPainter implements CoverPainter {
  public readonly painted: string[] = [];
  public releases = 0;
  public active = 0;
  public maximumActive = 0;
  private readonly pending: Array<{ id: string; finish: (succeeded: boolean) => void }> = [];

  public paint(target: SessionSummary): Promise<void> {
    this.painted.push(target.id);
    this.active += 1;
    this.maximumActive = Math.max(this.maximumActive, this.active);
    return new Promise((resolve, reject) => {
      this.pending.push({
        id: target.id,
        finish: (succeeded) => {
          this.active -= 1;
          if (succeeded) resolve();
          else reject(new Error(`${target.id} could not be drawn`));
        },
      });
    });
  }

  public release(): void {
    this.releases += 1;
  }

  /** Settle the oldest paint and let the queue react to it. */
  public async finishNext(succeeded = true): Promise<string> {
    const next = this.pending.shift();
    if (!next) throw new Error("Nothing is being painted.");
    next.finish(succeeded);
    await Bun.sleep(0);
    return next.id;
  }
}

describe("session cover queue", () => {
  test("paints missing covers one at a time and reports each one stored", async () => {
    const painter = new ControlledPainter();
    const saved: string[] = [];
    const queue = new SessionCoverQueue(painter, (id) => saved.push(id));

    queue.request([session("first"), session("covered", true), session("second")]);
    await Bun.sleep(0);
    expect(painter.painted).toEqual(["first"]);

    await painter.finishNext();
    expect(saved).toEqual(["first"]);
    expect(painter.painted).toEqual(["first", "second"]);
    expect(painter.releases).toBe(0);

    await painter.finishNext();
    expect(saved).toEqual(["first", "second"]);
    expect(painter.maximumActive).toBe(1);
    // Nothing is left to paint, so whatever painting held is let go.
    expect(painter.releases).toBe(1);
  });

  test("keeps going past a failure and does not try a failed session again", async () => {
    const painter = new ControlledPainter();
    const saved: string[] = [];
    const queue = new SessionCoverQueue(painter, (id) => saved.push(id));
    const listed = [session("broken"), session("fine")];

    queue.request(listed);
    await Bun.sleep(0);
    await painter.finishNext(false);
    await painter.finishNext();
    expect(saved).toEqual(["fine"]);

    queue.request(listed);
    await Bun.sleep(0);
    expect(painter.painted).toEqual(["broken", "fine"]);
  });

  test("follows the latest list while it works", async () => {
    const painter = new ControlledPainter();
    const queue = new SessionCoverQueue(painter, () => undefined);

    queue.request([session("open"), session("deleted"), session("kept")]);
    await Bun.sleep(0);
    // A refresh while the first cover is drawing: one session was deleted and one uploaded.
    queue.request([session("uploaded"), session("open"), session("kept")]);
    await Bun.sleep(0);
    expect(painter.painted).toEqual(["open"]);

    await painter.finishNext();
    await painter.finishNext();
    await painter.finishNext();
    expect(painter.painted).toEqual(["open", "uploaded", "kept"]);
    expect(painter.maximumActive).toBe(1);
    expect(painter.releases).toBe(1);
  });
});

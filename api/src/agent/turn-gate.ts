import { setImmediate } from "node:timers/promises";

import type { AgentLimits } from "../config.js";
import { ApiError } from "../errors.js";
import type { WaitForModel } from "./turn.js";

const RETRY_AFTER_SECONDS = 5;

export class BusyError extends ApiError {
  readonly retryAfterSeconds = RETRY_AFTER_SECONDS;

  constructor() {
    super(
      503,
      "BUSY",
      `Too many messages at once. Retry in ${String(RETRY_AFTER_SECONDS)} seconds.`,
    );
  }
}

export interface TurnPass {
  waitForModel: WaitForModel;
  leave(): void;
}

type Limits = Pick<AgentLimits, "AGENT_TURNS_WORKING" | "AGENT_TURNS_OPEN" | "AGENT_TURN_WAIT_MS">;

// One process has one processor for all its turns. A turn is open from its first query to its last,
// and works except while the model answers. Only so many may be open, or those that started would
// run out of time together; only so many may work, or each would slow the others. Whoever is let in
// is never turned away later: a turn back from the model goes before one that has not started, and
// what no reply waits for is done when nobody else is working.
export class TurnGate {
  private open = 0;
  private working = 0;
  private readonly returning = new Set<() => void>();
  private readonly arriving = new Set<() => void>();
  private readonly unhurried = new Set<() => void>();

  constructor(private readonly limits: Limits) {}

  // Throws before anything is read, written or spent.
  async enter(signal: AbortSignal): Promise<TurnPass> {
    await new Promise<void>((resolve, reject) => {
      const settle = (done: () => void) => (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", refuse);
        this.arriving.delete(start);
        done();
      };
      const start = settle(resolve);
      const refuse = settle(() => reject(new BusyError()));
      const timer = setTimeout(refuse, this.limits.AGENT_TURN_WAIT_MS);
      if (signal.aborted) return refuse();
      signal.addEventListener("abort", refuse);
      this.arriving.add(start);
      this.letIn();
    });
    let isOpen = true;
    return {
      waitForModel: (ask, meanwhile) => this.waitForModel(ask, meanwhile),
      leave: () => {
        if (!isOpen) return;
        isOpen = false;
        this.open--;
        this.stopWorking();
      },
    };
  }

  // Working when called, and again, whatever happens, when it is over.
  private async waitForModel<T>(
    ask: () => Promise<T>,
    meanwhile: (() => Promise<void>) | null,
  ): Promise<T> {
    const answer = ask();
    // Until it is awaited below, a failure would count as nobody's.
    const answered = answer.then(
      () => undefined,
      () => undefined,
    );
    // The request has to be on its way before this thread is kept busy.
    await setImmediate();
    await setImmediate();
    this.stopWorking();
    if (meanwhile) {
      await new Promise<void>((start) => {
        this.unhurried.add(start);
        // Now its own reply waits for it.
        void answered.then(() => {
          if (this.unhurried.delete(start)) this.resume(start);
        });
        this.letIn();
      });
      await meanwhile();
      this.stopWorking();
    }
    await answered;
    await new Promise<void>((start) => this.resume(start));
    return answer;
  }

  private resume(start: () => void): void {
    this.returning.add(start);
    this.letIn();
  }

  private stopWorking(): void {
    this.working--;
    this.letIn();
  }

  private letIn(): void {
    while (this.working < this.limits.AGENT_TURNS_WORKING) {
      const hasPlace = this.open < this.limits.AGENT_TURNS_OPEN;
      const from = [
        this.returning,
        ...(hasPlace ? [this.arriving] : []),
        ...(this.working === 0 ? [this.unhurried] : []),
      ].find((queue) => queue.size > 0);
      if (!from) return;
      const [start] = from;
      from.delete(start!);
      this.working++;
      if (from === this.arriving) this.open++;
      start!();
    }
  }
}

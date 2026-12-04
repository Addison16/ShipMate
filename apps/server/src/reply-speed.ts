import type { ReplySpeedDto } from "@shipmate/core";

/** The parts of pi's usage a speed needs. `reasoning` is part of `output` when it is given. */
interface CallUsage {
  output: number;
  reasoning?: number;
}

/**
 * Times a reply's model calls, from each call's first streamed piece to its end, so waiting for
 * the first word and running tools are left out. Thinking the provider keeps hidden is not
 * streamed, so its tokens are left out too when no thinking came through.
 */
export class ReplySpeed {
  #tokens = 0;
  #ms = 0;
  #firstAt: number | null = null;
  #sawThinking = false;

  /** Any streamed piece of an assistant message (text, thinking or a tool call). */
  piece(now: number, thinking = false) {
    if (this.#firstAt === null) this.#firstAt = now;
    if (thinking) this.#sawThinking = true;
  }

  /** An assistant message ended. */
  end(now: number, usage: CallUsage | undefined) {
    const first = this.#firstAt;
    const sawThinking = this.#sawThinking;
    this.#firstAt = null;
    this.#sawThinking = false;
    if (first === null || !usage) return;
    const hidden = !sawThinking && usage.reasoning ? usage.reasoning : 0;
    const tokens = usage.output - hidden;
    const ms = now - first;
    // A call that came back in one piece (no streaming) says nothing about speed.
    if (tokens <= 0 || ms <= 0) return;
    this.#tokens += tokens;
    this.#ms += ms;
  }

  /** Null until enough was written to give a fair number. */
  result(): ReplySpeedDto | null {
    if (this.#tokens < 5 || this.#ms < 250) return null;
    return {
      tokensPerSecond: Math.round((this.#tokens / this.#ms) * 10_000) / 10,
      tokens: this.#tokens,
      ms: Math.round(this.#ms),
    };
  }
}

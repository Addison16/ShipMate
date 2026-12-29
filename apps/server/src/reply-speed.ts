import type { ReplySpeedDto, TokenRateDto } from "@shipmate/core";

/** The parts of pi's usage a speed needs. `reasoning` is part of `output` when it is given. */
interface CallUsage {
  output: number;
  reasoning?: number;
}

const WINDOW_MS = 1000;
const SAMPLE_MS = 250;
const CHARS_PER_TOKEN = 4;

interface Sample {
  at: number;
  chars: number;
  tokens: number;
}

/**
 * One meter per live reply. Sample at the source, before draft review, WebSocket
 * batching or a sleeping phone can change the apparent speed. Never retain text.
 */
export class LiveReplySpeed {
  #samples: Sample[] = [];
  #lastAt = 0;
  #chars = 0;
  #ms = 0;
  #idle: NodeJS.Timeout | undefined;

  constructor(private readonly send: (rate: TokenRateDto) => void) {}

  piece(now: number, length: number, tokens = 0) {
    if (!length) return;
    // A single large block (for instance a completed CLI message) has no timing.
    if (length > 400 && !tokens) {
      this.pause();
      return;
    }
    const gap = now - this.#lastAt;
    if (gap >= WINDOW_MS || gap < 0) this.pause();
    this.#lastAt = now;
    const last = this.#samples.at(-1);
    if (!last) {
      this.#samples.push({ at: now, chars: this.#chars, tokens });
      return;
    }
    this.#chars += length;
    this.#ms += gap;
    this.#idle?.refresh();
    if (now - last.at < SAMPLE_MS) return;
    this.#samples.push({ at: now, chars: this.#chars, tokens });
    while (this.#samples.length > 2 && (this.#samples[0]?.at ?? now) < now - WINDOW_MS)
      this.#samples.shift();
    const first = this.#samples[0] ?? last;
    // A single final usage total is not a live counter. Require two increasing counts.
    const exact = first.tokens > 0 && tokens > first.tokens && tokens > last.tokens;
    const count = exact ? tokens - first.tokens : (this.#chars - first.chars) / CHARS_PER_TOKEN;
    const rate = (count * 1000) / (now - first.at);
    this.send({ tokensPerSecond: Math.round(rate * 10) / 10, exact });
    this.#idle ??= setTimeout(() => this.pause(), WINDOW_MS).unref();
  }

  /** Separate model calls, tools, reviews and silent stalls. No rate carries across a gap. */
  pause() {
    this.#samples.length = 0;
    if (!this.#idle) return;
    clearTimeout(this.#idle);
    this.#idle = undefined;
    this.send({ tokensPerSecond: 0, exact: true });
  }

  /** Only used when the engine did not return a measured average. */
  finish(): TokenRateDto | undefined {
    clearTimeout(this.#idle);
    this.#idle = undefined;
    if (this.#ms < SAMPLE_MS || !this.#chars) return;
    const rate = (this.#chars * 1000) / (CHARS_PER_TOKEN * this.#ms);
    return { tokensPerSecond: Math.round(rate * 10) / 10, exact: false };
  }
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
  piece(now: number, thinking = false, usage?: CallUsage) {
    if (this.#firstAt === null) this.#firstAt = now;
    if (thinking) this.#sawThinking = true;
    return usage ? this.#streamed(usage) : 0;
  }

  #streamed(usage: CallUsage) {
    return usage.output - (this.#sawThinking ? 0 : (usage.reasoning ?? 0));
  }

  /** An assistant message ended. */
  end(now: number, usage: CallUsage | undefined) {
    const first = this.#firstAt;
    const tokens = usage ? this.#streamed(usage) : 0;
    this.#firstAt = null;
    this.#sawThinking = false;
    if (first === null) return;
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

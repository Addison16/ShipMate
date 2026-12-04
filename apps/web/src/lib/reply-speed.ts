/**
 * A live guess at how fast a reply is being written, from the text as it streams in: about four
 * letters to a token. Pauses (tools, thinking that is not shown) are left out, and engines that
 * send whole blocks at once (Codex) give no guess at all.
 */
export class SpeedEstimate {
  #chars = 0;
  #activeMs = 0;
  #last: number | null = null;
  #blocks = false;

  /** A piece of text arrived at `now` (ms). */
  add(text: string, now: number) {
    if (text.length > BLOCK) {
      // A whole message at once: no way to tell how long it took to write.
      this.#blocks = true;
      this.#last = null;
      return;
    }
    const gap = this.#last === null ? null : now - this.#last;
    this.#last = now;
    // The first piece after a pause starts the clock; its own letters came before it.
    if (gap === null || gap > PAUSE) return;
    this.#activeMs += gap;
    this.#chars += text.length;
  }

  /** Tokens a second, or null when there is not enough to go on. */
  value(): number | null {
    if (this.#blocks || this.#activeMs < 1000 || this.#chars < 60) return null;
    return Math.round(this.#chars / 4 / (this.#activeMs / 1000));
  }
}

const BLOCK = 400;
const PAUSE = 2000;

/** 42.37 → "42", 7.25 → "7.3", 0.42 → "0.4". */
export function speedText(tokensPerSecond: number): string {
  if (tokensPerSecond >= 10) return String(Math.round(tokensPerSecond));
  return String(Math.round(tokensPerSecond * 10) / 10);
}

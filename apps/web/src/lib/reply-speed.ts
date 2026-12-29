import type { ServerEvent, TokenRateDto } from "@shipmate/core";

export interface ChatSpeed {
  streams: ReadonlyMap<string, TokenRateDto | undefined>;
  last: TokenRateDto | null;
}

export const emptySpeed: ChatSpeed = { streams: new Map(), last: null };

/** Never show a previous reply's average as the current speed. When helpers
 * overlap, prefer the stream that most recently produced output. */
export function displayedRate(state: ChatSpeed) {
  if (!state.streams.size) return state.last;
  let rate: TokenRateDto | null = null;
  for (const value of state.streams.values()) {
    if (value && (!rate || value.tokensPerSecond > 0)) rate = value;
  }
  return rate;
}

/** Events for one conversation, including a snapshot after the phone reconnects. */
export function updateSpeed(state: ChatSpeed, event: ServerEvent): ChatSpeed {
  switch (event.type) {
    case "live": {
      const streams = new Map<string, TokenRateDto | undefined>();
      for (const item of event.items)
        if (item.kind === "stream") streams.set(item.streamId, item.rate);
      return { streams, last: state.last };
    }
    case "stream_start":
      return { streams: new Map(state.streams).set(event.streamId, undefined), last: null };
    case "reply_speed": {
      if (!state.streams.has(event.streamId)) return state;
      const streams = new Map(state.streams);
      streams.delete(event.streamId);
      streams.set(event.streamId, event.rate);
      return { ...state, streams };
    }
    case "stream_end": {
      const streams = new Map(state.streams);
      if (!streams.delete(event.streamId)) return state;
      return { streams, last: event.average ?? state.last };
    }
    case "status":
      return !event.busy && state.streams.size ? { ...state, streams: new Map() } : state;
    default:
      return state;
  }
}

/** 42.37 → "42", 7.25 → "7.3", 0.42 → "0.4". */
export function speedText(tokensPerSecond: number): string {
  if (tokensPerSecond >= 10) return String(Math.round(tokensPerSecond));
  return String(Math.round(tokensPerSecond * 10) / 10);
}

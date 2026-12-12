import {
  type ChatGptStatusDto,
  type CompleteChatGptSignInRequest,
  chatGptCallbackProblem,
  parseChatGptCallback,
} from "@shipmate/core";
import { request } from "../api.js";

type Reply = { chatgpt: ChatGptStatusDto };

/** Sign in with ChatGPT (owner only). No call ever receives a token. */
export const chatgptApi = {
  status: () => request<Reply>("GET", "/api/providers/chatgpt").then((r) => r.chatgpt),
  refresh: () => request<Reply>("POST", "/api/providers/chatgpt/models").then((r) => r.chatgpt),
  start: () => request<Reply>("POST", "/api/providers/chatgpt/start").then((r) => r.chatgpt),
  cancel: () => request<Reply>("DELETE", "/api/providers/chatgpt/start").then((r) => r.chatgpt),
  complete: (callbackUrl: string) =>
    request<Reply>("POST", "/api/providers/chatgpt/complete", {
      callbackUrl,
    } satisfies CompleteChatGptSignInRequest).then((r) => r.chatgpt),
  signOut: () => request<Reply>("DELETE", "/api/providers/chatgpt").then((r) => r.chatgpt),
};

/**
 * Quick client-side check of a pasted callback address, so an obvious mistake (copying the
 * sign-in link itself, or an address without a code) is explained before the round trip.
 * Returns an error message, or null when it looks right.
 */
export function callbackProblem(input: string): string | null {
  try {
    return chatGptCallbackProblem(parseChatGptCallback(input));
  } catch (err) {
    return (err as Error).message;
  }
}

/** "plus" → "Plus", "pro" → "Pro"; null stays null. */
export function planLabel(plan: string | null): string | null {
  if (!plan) return null;
  return plan
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(" ");
}

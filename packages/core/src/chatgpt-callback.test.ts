import { describe, expect, it } from "vitest";
import {
  CHATGPT_REDIRECT_URI,
  chatGptCallbackProblem,
  parseChatGptCallback,
} from "./chatgpt-callback.js";

const query = "scope=openid&code=a%2Bb%26c%23d%2520&state=s&client_id=issued";
const callback = `${CHATGPT_REDIRECT_URI}?${query}`;

describe("pasted ChatGPT callback", () => {
  it.each([
    callback,
    ` ${callback} `,
    callback.replace("127.0.0.1", "localhost"),
    callback.replace("http://", ""),
    query,
    `?${query}`,
    encodeURIComponent(callback),
    callback.replaceAll("&", "&amp;"),
    `${callback}#done`,
  ])("preserves code bytes and required fields in supported paste formats (%#)", (input) => {
    const url = parseChatGptCallback(input);
    expect(url.origin + url.pathname).toBe(CHATGPT_REDIRECT_URI);
    expect(url.searchParams.get("code")).toBe("a+b&c#d%20");
    expect(url.searchParams.get("state")).toBe("s");
    expect(url.searchParams.get("client_id")).toBe("issued");
    expect(chatGptCallbackProblem(url)).toBeNull();
  });

  it("distinguishes a missing code, state and issued client ID", () => {
    const problem = (query: string) => chatGptCallbackProblem(parseChatGptCallback(query));
    expect(problem("state=s&client_id=i")).toMatch(/no sign-in code/);
    expect(problem("code=c&client_id=i")).toMatch(/code is present.*state/);
    expect(problem("code=c&state=s")).toMatch(/code is present.*client_id/);
    expect(problem("code=c&state=s&client_id=%20")).toMatch(/client_id/);
    expect(problem("code=c&state=s&client_id=dynamic_agent_client")).toMatch(/client_id/);
  });

  it.each([
    "https://auth.openai.com/api/accounts/authorize?code=c",
    "http://example.com:1455/auth/callback?code=c",
    "http://localhost:1456/auth/callback?code=c",
    "http://localhost:1455/elsewhere?code=c",
    "http://user:pass@localhost:1455/auth/callback?code=c",
    "https%3A%2F%2Flocalhost%ZZ",
    `${callback}&code=other`,
    `${callback}&state=other`,
    `${callback}&client_id=other`,
  ])("rejects unrelated, malformed and ambiguous addresses (%#)", (input) => {
    expect(() => parseChatGptCallback(input)).toThrow();
  });

  it("does not treat an issuer parameter as the sign-in page or echo pasted values in errors", () => {
    expect(
      chatGptCallbackProblem(parseChatGptCallback(`${callback}&iss=https://auth.openai.com`)),
    ).toBeNull();
    expect(
      chatGptCallbackProblem(parseChatGptCallback("error=sensitive-value&state=s")),
    ).not.toContain("sensitive-value");
  });
});

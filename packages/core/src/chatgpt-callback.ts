/** The exact loopback URI used by pi's ChatGPT subscription sign-in. */
export const CHATGPT_REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";

/** Parse pasted addresses consistently in the browser and server, without logging their values. */
export function parseChatGptCallback(input: string): URL {
  let text = input.trim();
  if (!text) throw new Error("Paste the address your browser ended up on.");
  // Some copy/share actions encode the entire address. Decode that wrapper only; decoding
  // a normal URL again would corrupt encoded +, &, # or % inside the one-time code.
  if (/^https?%3a%2f%2f/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      throw new Error(
        "That address is incomplete or incorrectly encoded. Copy it again from the address bar.",
      );
    }
  }
  text = text.replace(/&amp;/g, "&");
  let url: URL;
  try {
    // Query-only pastes can start with scope or any other returned parameter.
    url = new URL(
      /^\??[a-z_][a-z_0-9]*=/i.test(text)
        ? `${CHATGPT_REDIRECT_URI}?${text.replace(/^\?/, "")}`
        : /^https?:\/\//i.test(text)
          ? text
          : `http://${text}`,
    );
  } catch {
    throw new Error("Paste the whole address from the browser's address bar.");
  }
  if (url.hostname === "auth.openai.com") {
    throw new Error(
      "That is the sign-in link. Paste the address the browser lands on afterwards (it starts with http://127.0.0.1:1455 or http://localhost:1455).",
    );
  }
  const expected = new URL(CHATGPT_REDIRECT_URI);
  if (
    url.protocol !== expected.protocol ||
    ![expected.hostname, "localhost"].includes(url.hostname) ||
    url.port !== expected.port ||
    url.pathname !== expected.pathname ||
    url.username ||
    url.password
  ) {
    throw new Error(
      `The address should start with ${CHATGPT_REDIRECT_URI} (localhost:1455 also works).`,
    );
  }
  for (const field of ["code", "state", "client_id", "error"]) {
    if (url.searchParams.getAll(field).length > 1) {
      throw new Error(
        `That address repeats ${field}. Copy the whole address from the latest sign-in attempt.`,
      );
    }
  }
  const out = new URL(CHATGPT_REDIRECT_URI);
  out.search = url.search;
  return out;
}

/** Registration needs all three fields; a missing client ID must not be called a missing code. */
export function chatGptCallbackProblem(url: URL): string | null {
  if (url.searchParams.get("error"))
    return "ChatGPT did not approve this sign-in. Cancel it and start again.";
  if (!url.searchParams.get("code")?.trim()) {
    return "That address has no sign-in code. Copy the whole address from the address bar.";
  }
  if (!url.searchParams.get("state")?.trim()) {
    return "The sign-in code is present, but state is missing. Copy the complete address from the latest sign-in attempt.";
  }
  const clientId = url.searchParams.get("client_id")?.trim();
  if (!clientId || clientId === "dynamic_agent_client") {
    return "The sign-in code is present, but OpenAI's issued client_id is missing. Copy the complete return address. If it has no client_id, cancel and start again from Shipmate's ChatGPT plan card; the registration is incomplete.";
  }
  return null;
}

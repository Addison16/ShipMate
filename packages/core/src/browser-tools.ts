/** Direct tools from Shipmate's Browser server. Selection never registers a tool. */
export const browserNavigate = "mcp__browser__browser_navigate";
export const browserSnapshot = "mcp__browser__browser_snapshot";
export const browserClick = "mcp__browser__browser_click";
export const browserEvaluate = "mcp__browser__browser_evaluate";
export const browserRequest =
  /\b(?:playwright|browser|browse|browsing|websites?|web ?pages?|rendered (?:page|site|content)|open (?:this |the )?link|(?:check|search|look it up) online|(?:web|internet) access|access (?:the )?(?:web|internet))\b|https?:\/\//i;

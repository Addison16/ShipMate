import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** Who can open an app's own address: nobody (no link), people signed in here, or anyone. */
export type AppLink = "none" | "members" | "anyone";

/** What `publish_app` needs from the server. */
export interface AppHost {
  /**
   * Bundle the app at `path` (an HTML file, or a folder with index.html) and show it on the
   * reply. Returns what to tell the model.
   */
  publish(input: { path: string; title?: string; link: AppLink }): Promise<string>;
}

/** Publishing an app the crew member wrote as files, so a big app does not have to fit in a reply. */
export function appTools(host: AppHost): ToolDefinition[] {
  return [
    defineTool({
      name: "publish_app",
      label: "Publish app",
      description:
        "Show an app or game you wrote as files on your reply, where the person opens and uses it like an app written in a code block. Use it for apps too big for one reply. `path`: the app's folder (with index.html) or its .html file, in your working folder. Its own .js, .css, images, sounds and JSON next to it are put inside it; ES modules, JSX and TypeScript are fine. It runs offline: nothing from the internet. Publish again with the same title after a change; it becomes the next version.",
      promptSnippet: "publish_app: show an app you wrote as files on your reply",
      parameters: Type.Object({
        path: Type.String({
          description: "the app's folder (holding index.html) or its .html file",
        }),
        title: Type.Optional(
          Type.String({
            description: "short name of the app; defaults to the page's <title>",
          }),
        ),
        link: Type.Optional(
          Type.Union([Type.Literal("none"), Type.Literal("members"), Type.Literal("anyone")], {
            description:
              "also give the app its own address (to open full screen or add to a phone's Home Screen): members = only people signed in here, anyone = anyone with the link. Default none.",
          }),
        ),
      }),
      executionMode: "sequential",
      async execute(_id, p) {
        const text = await host.publish({
          path: p.path.trim(),
          ...(p.title?.trim() ? { title: p.title.trim().slice(0, 80) } : {}),
          link: p.link ?? "none",
        });
        return { content: [{ type: "text" as const, text }], details: undefined };
      },
    }),
  ];
}

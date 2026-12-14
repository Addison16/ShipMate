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
  publish(input: {
    path: string;
    title?: string;
    icon?: { svg: string; accent: string };
    link: AppLink;
    checkOnly?: boolean;
  }): Promise<string>;
}

/** Publishing an app the crew member wrote as files, so a big app does not have to fit in a reply. */
export function appTools(host: AppHost): ToolDefinition[] {
  return [
    defineTool({
      name: "publish_app",
      label: "Publish app",
      description:
        "Check and publish an offline app or game from files in your working folder. Bundles scripts, styles, images, sounds and JSON. Supports ES modules, JSX and TypeScript. Use checkOnly to debug without publishing. Fix reported problems and check again. Publish with the same title for a new version.",
      promptSnippet: "publish_app: show an app you wrote as files on your reply",
      parameters: Type.Object({
        path: Type.String({
          description: "the app's folder (holding index.html) or its .html file",
        }),
        checkOnly: Type.Optional(
          Type.Boolean({
            description:
              "Check this build without creating an app, version or link. Omit to check and publish.",
          }),
        ),
        title: Type.Optional(
          Type.String({
            description: "short name of the app; defaults to the page's <title>",
          }),
        ),
        icon: Type.Optional(
          Type.Object({
            svg: Type.String({
              maxLength: 20000,
              description:
                "Original SVG logo with a viewBox and currentColor shapes, no scripts, references or fonts.",
            }),
            accent: Type.String({
              pattern: "^#[0-9a-fA-F]{6}$",
              description: "Tile background color, e.g. #4338ca.",
            }),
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
          ...(p.checkOnly ? { checkOnly: true } : {}),
          ...(p.title?.trim() ? { title: p.title.trim().slice(0, 80) } : {}),
          ...(p.icon ? { icon: p.icon } : {}),
          link: p.link ?? "none",
        });
        return { content: [{ type: "text" as const, text }], details: undefined };
      },
    }),
  ];
}

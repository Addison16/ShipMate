import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { downloadToken, ServerFiles, SharedDownload } from "./ServerFiles.js";

const host = { id: "dcd", name: "tower" };
const stamp = "2026-01-31T20:00:00Z";
let data: object;
vi.mock("../lib/useResource.js", () => ({
  useResource: () => ({ data, loading: false, error: null }),
}));
const render = (attrs: object) => {
  data = { enabled: true, entries: [], shares: [], truncated: false, path: "", ...attrs };
  return renderToStaticMarkup(<ServerFiles host={host} />);
};

describe("Server file explorer", () => {
  it("shows read-only mapping instructions until the folder is available", () => {
    const html = render({ enabled: false });
    expect(html).toContain("SHIPMATE_FILE_ROOT");
    expect(html).toContain("/srv/shipmate-files/tower.locations/Projects");
    expect(html).toContain("Copy container path");
    expect(html).toContain("Read Only");
    expect(html).not.toContain("<form");
  });

  it("distinguishes mapped files from names in the original folder", () => {
    const html = render({
      entries: [
        { name: "notes.txt", location: true, dir: false, size: 1, modified: stamp },
        { name: "notes.txt", dir: false, size: 1, modified: stamp },
      ],
      shares: [{ id: "a", path: ":Projects/demo.txt", expires: stamp }],
    });
    expect(html).toContain("Add another folder or file");
    expect(html).toContain('value=":notes.txt"');
    expect(html).toContain('value="notes.txt"');
    expect(html).toContain("Locations / Projects/demo.txt");
  });

  it("offers a native POST download and sharing on files only, and keeps names as plain text", () => {
    const html = render({
      entries: [
        { name: "Photos", dir: true, size: 4096, modified: stamp },
        { name: "<report>.csv", dir: false, size: 1536, modified: stamp },
      ],
      truncated: true,
      shares: [{ id: "123", path: "notes.txt", expires: stamp }],
    });
    expect(html).toContain("Photos");
    expect(html).toContain("1.5 KB");
    expect(html).toContain("Share &lt;report&gt;.csv");
    expect(html).not.toContain("Share Photos");
    expect(html).toContain('action="/api/servers/dcd/files/download"');
    expect(html).toContain('method="post"');
    expect(html).toContain('name="path" value="&lt;report&gt;.csv"');
    expect(html).toContain("1,000 entries");
    expect(html).toContain("Revoke");
    expect(html).toContain("notes.txt");
    expect(html).not.toContain("#/download/");
  });

  it("keeps the public download token out of the action and rejects malformed links", () => {
    const token = `${"ab-_".repeat(10)}123`;
    expect(downloadToken(`#/download/${token}`)).toEqual(token);
    for (const hash of [
      `#/download/${token}?other`,
      `#/shared/${token}`,
      "#/download/123",
      `#/download/${token}/file`,
    ])
      expect(downloadToken(hash)).toBeNull();
    const html = renderToStaticMarkup(<SharedDownload token={token} />);
    expect(html).toContain('action="/api/shared/files/download"');
    expect(html).toContain('method="post"');
    expect(html).toContain(`name="token" value="${token}"`);
    expect(html.split(token)).toHaveLength(2);
    expect(html).not.toContain("Servers");
  });
});

import type { ApprovalDto } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApprovalCard } from "./ApprovalCard.js";

const approval: ApprovalDto = {
  id: "q1",
  conversationId: "c1",
  routineId: null,
  crew: { slug: "builder", name: "Builder" },
  toolName: "ask_person",
  summary: "How should the level end?",
  detail: "",
  createdAt: "2026-12-12T12:00:00Z",
};

vi.mock("../appearance.js", () => ({
  useCrewName: () => (name: string) => name,
  useThemeText: () => (s: string) => s.replace("Bridge", "Chat"),
}));
vi.mock("../approvals.js", () => ({
  useApprovals: () => ({ pending: [approval], answering: [], errors: {}, answer: vi.fn() }),
}));

describe("pending question cards", () => {
  it("shows a labeled answer field immediately alongside suggestions and Skip", () => {
    const question = { text: approval.summary, options: [{ label: "Boss fight" }] };
    const html = renderToStaticMarkup(<ApprovalCard approval={{ ...approval, question }} />);
    const fieldId = html.match(/<textarea[^>]* id="([^"]+)"/)?.[1];
    expect(fieldId).toBeTruthy();
    expect(html).toContain(`for="${fieldId}"`);
    expect(html).toContain("Type my answer");
    expect(html).toMatch(/<textarea[^>]*maxLength="2000"/i);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send answer<\/button>/);
    expect(html).toContain("Boss fight");
    expect(html).toContain(">Skip</button>");
  });

  it("keeps the field available when there are no suggested answers", () => {
    const question = { text: approval.summary, options: [] };
    const html = renderToStaticMarkup(<ApprovalCard approval={{ ...approval, question }} />);
    expect(html).toContain("<textarea");
    expect(html).toContain(">Send answer</button>");
  });
});

it("displays server risks and official sources before a single-use approval", () => {
  const html = renderToStaticMarkup(
    <ApprovalCard
      approval={{
        ...approval,
        toolName: "server.change",
        summary: "Restart Bridge on tower",
        everyTime: true,
        serverChange: {
          impact: "Brief interruption",
          command: "docker ps -a",
          reason: "Health check failed",
          urls: ["https://docs.unraid.net/"],
          expires: "2026-12-12T12:05:00Z",
        },
      }}
    />,
  );
  expect(html).toContain('href="https://docs.unraid.net/"');
  expect(html).toContain("Restart Bridge on tower");
  expect(html).toContain("Brief interruption");
  expect(html).toContain("Full command on the server");
  expect(html).toContain("docker ps -a");
  expect(html).toContain("Health check failed");
  expect(html).toContain(">Approve</button>");
  expect(html).not.toContain("Always allow");
});

it("shows the exact proxy change, retained TLS and a one-time decision", () => {
  const html = renderToStaticMarkup(
    <ApprovalCard
      approval={{
        ...approval,
        toolName: "server.proxy",
        summary: "Review proxy on tower",
        everyTime: true,
        serverChange: {
          impact: "May expose a new service",
          reason: "Replace the upstream",
          urls: [],
          expires: approval.createdAt,
          proxy: {
            domain: "printer.example.test",
            from: "192.168.1.12",
            to: "192.168.1.48",
            port: 80,
            scheme: "http",
            certificateId: 7,
            forceSsl: true,
            locations: 1,
            advanced: false,
          },
        },
      }}
    />,
  );
  for (const value of [
    "printer.example.test",
    "http://192.168.1.12:80",
    "http://192.168.1.48:80",
    "Certificate #7",
    "Force SSL on",
    "custom routes",
    ">Allow once</button>",
    ">Decline</button>",
  ])
    expect(html).toContain(value);
  expect(html).not.toContain("Always allow");
});

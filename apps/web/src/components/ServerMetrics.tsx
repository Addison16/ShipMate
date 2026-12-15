import type { ServerDetail, ServerSample } from "@shipmate/core";
import { useId } from "react";
import { NavIcon } from "./icons.js";
import { cx, focusRing } from "./ui.js";

type Key = "cpu" | "gpu" | "memory" | "disk";
const labels = { cpu: "CPU", gpu: "GPU", memory: "Memory", disk: "Storage" };
const colors = {
  cpu: "text-teal-600 dark:text-teal-400",
  gpu: "text-violet-600 dark:text-violet-400",
  memory: "text-sky-600 dark:text-sky-400",
  disk: "text-amber-600 dark:text-amber-400",
};
const percent = (n?: number) => (n === undefined ? "—" : `${Math.round(n)}%`);
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

function Trend({
  samples,
  metric,
  value,
}: {
  samples: ServerSample[];
  metric: Key;
  value: number | undefined;
}) {
  const fill = useId();
  const first = samples[0]?.at ?? 0;
  const span = (samples.at(-1)?.at ?? first) - first;
  // Use real elapsed time, a shared 0–100% scale and separate paths across gaps.
  const segments: Array<{ at: number; start: string; points: string[] }> = [];
  let previous: number | undefined;
  if (span > 0) {
    for (const sample of samples) {
      const reading = sample[metric];
      if (reading === undefined) {
        previous = undefined;
        continue;
      }
      const x = 4 + 192 * ((sample.at - first) / span);
      const y = 50 - 46 * (reading / 100);
      if (previous === undefined || sample.at - previous > 30_000)
        segments.push({ at: sample.at, start: x.toFixed(1), points: [] });
      segments.at(-1)?.points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
      previous = sample.at;
    }
  }
  if (!segments.length) {
    if (value === undefined) return null;
    return (
      <div
        aria-hidden="true"
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"
      >
        <div className="h-full rounded-full bg-current" style={{ width: `${value}%` }} />
      </div>
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 54"
      preserveAspectRatio="none"
      className="mt-1 h-12 w-full overflow-visible"
    >
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="currentColor" stopOpacity=".28" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
        </linearGradient>
      </defs>
      <path
        d="M4 4H196M4 27H196M4 50H196"
        stroke="currentColor"
        strokeDasharray="3 4"
        opacity=".22"
      />
      {segments.map(({ at, start, points }) => {
        const last = points[points.length - 1];
        const line = `M${points.join(" L")}`;
        return (
          <g key={at}>
            <path d={`${line} V50 H${start} Z`} fill={`url(#${fill})`} />
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={`M${last}h0`}
              stroke="currentColor"
              strokeWidth="5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </svg>
  );
}

export function ServerMetrics({ host: h }: { host: ServerDetail }) {
  const samples = h.samples ?? [];
  const elapsed = Math.round(((samples.at(-1)?.at ?? 0) - (samples[0]?.at ?? 0)) / 1000);
  const period = elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
  const showGpu =
    h.gpuPercent !== undefined || !!h.gpuCount || samples.some((s) => s.gpu !== undefined);
  const keys: Key[] = showGpu ? ["cpu", "gpu", "memory", "disk"] : ["cpu", "memory", "disk"];
  const hasHistory = elapsed > 0 && samples.some((s) => keys.some((k) => s[k] !== undefined));
  const unknown = h.targets.filter(
    (t) => t.sshOnly && ["present", "unknown", "missing"].includes(t.state),
  ).length;
  const running = h.targets.filter((t) => t.state.toLowerCase() === "running").length;
  const used =
    h.totalMiB && h.availableMiB !== undefined && h.availableMiB <= h.totalMiB
      ? h.totalMiB - h.availableMiB
      : undefined;
  const ram = h.totalMiB && used !== undefined ? (100 * used) / h.totalMiB : undefined;
  const value = { cpu: h.cpuPercent, gpu: h.gpuPercent, memory: ram, disk: h.diskUsedPercent };
  const load = h.load !== undefined ? `1 min load ${h.load.toFixed(2)}` : "";
  const detail = {
    cpu: [h.cpuCount && `${h.cpuCount} logical CPUs`, load].filter(Boolean).join(" · "),
    gpu:
      h.gpuCount && h.gpuCount > 1
        ? `Busiest of ${h.gpuCount} GPUs`
        : h.gpuPercent !== undefined
          ? "GPU utilization"
          : "No reading",
    memory:
      used !== undefined && h.totalMiB
        ? h.totalMiB >= 1024
          ? `${(used / 1024).toFixed(1)} of ${(h.totalMiB / 1024).toFixed(1)} GiB`
          : `${used} of ${h.totalMiB} MiB`
        : "",
    disk: h.diskUsedPercent !== undefined ? `${percent(100 - h.diskUsedPercent)} free` : "",
  };

  return (
    <>
      <dl
        className={cx(
          "grid grid-cols-2 gap-px bg-slate-200 dark:bg-slate-700",
          showGpu ? "@2xl:grid-cols-4" : "@xl:grid-cols-3",
        )}
      >
        {keys.map((key) => {
          const n = value[key];
          return (
            <div
              key={key}
              className={cx(
                "flex min-w-0 flex-col bg-white px-3 py-3 @lg:px-5 dark:bg-slate-900",
                !showGpu && key === "cpu" && "col-span-2 @xl:col-span-1",
              )}
            >
              <dt className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span className={cx("size-2 rounded-full bg-current", colors[key])} />
                {labels[key]}
              </dt>
              <dd className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {percent(n)}
              </dd>
              <dd className="mb-auto text-xs text-slate-600 tabular-nums dark:text-slate-300">
                {detail[key] || (n === undefined ? "No reading" : "In use")}
              </dd>
              {(n !== undefined || (hasHistory && samples.some((s) => s[key] !== undefined))) && (
                <dd className={colors[key]}>
                  <Trend samples={samples} metric={key} value={n} />
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs tabular-nums @lg:px-5 dark:border-slate-700 dark:bg-slate-800">
        <span className="flex items-center gap-2">
          <NavIcon name="sandbox" size={15} />
          {h.targets.length
            ? unknown
              ? `${running} running · ${unknown} without a current state`
              : `${running} / ${h.targets.length} workloads running`
            : "No workloads reported"}
        </span>
        {hasHistory && (
          <span>
            {samples.length} reports · {period}
          </span>
        )}
      </div>
      {hasHistory && (
        <details className="group px-3 @lg:px-5">
          <summary
            className={cx(
              "flex cursor-pointer list-none items-center justify-center gap-1 rounded py-2 text-xs font-medium text-accent-700 dark:text-accent-300 [&::-webkit-details-marker]:hidden",
              focusRing,
            )}
          >
            View readings
            <span className="transition-transform group-open:rotate-90">
              <NavIcon name="chevron" size={14} />
            </span>
          </summary>
          <div className="mb-3 max-h-52 overflow-auto">
            <table className="w-full text-right text-xs tabular-nums">
              <caption className="sr-only">Recent usage by report time, newest first</caption>
              <thead className="sticky top-0 bg-white dark:bg-slate-900">
                <tr>
                  <th scope="col" className="py-2 text-left">
                    Local time
                  </th>
                  {keys.map((key) => (
                    <th key={key} scope="col">
                      {labels[key]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...samples].reverse().map((s) => (
                  <tr key={s.at}>
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {time.format(s.at)}
                    </th>
                    {keys.map((key) => (
                      <td key={key}>{percent(s[key])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}

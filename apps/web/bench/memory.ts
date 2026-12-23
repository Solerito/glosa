/**
 * Memoria privada de los renderers de Chromium según el sistema operativo. `performance.memory` no
 * ve la memoria del wasm.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Browser } from "@playwright/test";

const INTERVAL_MS = 50;

export interface MemoryResult {
  beforeMb: number;
  peakMb: number;
  samples: number;
}

type Sample = Map<number, number>;

/** Emite una muestra (PID y bytes) por vuelta hasta que se llama a `stop`. */
function watchSystem(pids: () => number[], onSample: (sample: Sample) => void): () => void {
  if (process.platform === "win32") {
    const script = [
      "while ($true) {",
      "  Get-Process -Name chrome,chrome-headless-shell -ErrorAction SilentlyContinue |",
      '    ForEach-Object { [Console]::Out.WriteLine("$($_.Id) $($_.PrivateMemorySize64)") }',
      "  [Console]::Out.WriteLine('-')",
      `  Start-Sleep -Milliseconds ${INTERVAL_MS}`,
      "}",
    ].join("\n");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
    let pending = "";
    let sample: Sample = new Map();
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString()).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "-") {
          onSample(sample);
          sample = new Map();
          continue;
        }
        const [pid, bytes] = line.split(" ").map(Number);
        if (pid !== undefined && bytes !== undefined) sample.set(pid, bytes);
      }
    });
    return () => child.kill();
  }

  // Linux: la memoria anónima y la intercambiada de cada proceso.
  const timer = setInterval(() => {
    const sample: Sample = new Map();
    for (const pid of pids()) {
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        const kb = (key: string) =>
          Number(new RegExp(`${key}:\\s+(\\d+)`).exec(status)?.[1] ?? Number.NaN);
        sample.set(pid, (kb("RssAnon") + kb("VmSwap")) * 1024);
      } catch {
        // El proceso ya no está.
      }
    }
    onSample(sample);
  }, INTERVAL_MS);
  return () => clearInterval(timer);
}

/** Máximo del renderer que más ocupa mientras dura `during`, y lo que ocupaba antes. */
export async function measureMemory(
  browser: Browser,
  during: () => Promise<void>,
): Promise<MemoryResult | null> {
  if (process.platform !== "win32" && process.platform !== "linux") return null;
  const session = await browser.newBrowserCDPSession();
  const renderers = async () => {
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    return processInfo.filter((item) => item.type === "renderer").map((item) => item.id);
  };
  let pids = await renderers();
  const samples: Sample[] = [];
  const stop = watchSystem(
    () => pids,
    (sample) => samples.push(sample),
  );
  try {
    // PowerShell tarda en arrancar: hacen falta muestras antes de empezar.
    await waitFor(() => samples.length >= 3);
    const before = samples.at(-1) ?? new Map();
    const first = samples.length;
    await during();
    pids = await renderers();
    const end = samples.length;
    await waitFor(() => samples.length >= end + 2);

    let peak = 0;
    let chosen = 0;
    const taken = samples.slice(first);
    for (const sample of taken) {
      for (const pid of pids) {
        const bytes = sample.get(pid) ?? 0;
        if (bytes > peak) {
          peak = bytes;
          chosen = pid;
        }
      }
    }
    const toMb = (bytes: number) => bytes / 1024 / 1024;
    return { beforeMb: toMb(before.get(chosen) ?? 0), peakMb: toMb(peak), samples: taken.length };
  } finally {
    stop();
    await session.detach();
  }
}

async function waitFor(done: () => boolean): Promise<void> {
  const limit = Date.now() + 20_000;
  while (!done()) {
    if (Date.now() > limit) throw new Error("no llegan muestras de memoria");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

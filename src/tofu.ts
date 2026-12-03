import { spawn } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { writeAudit, type AuditEntry } from "./audit.js";

export interface RunResult {
  command: string;
  args: string[];
  cwd: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

export class SafetyError extends Error {}

/** The directory where OpenTofu runs. Deliberately explicit: never inferred from prompts. */
export function workdir(): string {
  return resolve(process.env.TOFU_WORKDIR ?? process.cwd());
}

export function binary(): string {
  return process.env.TOFU_BIN ?? "tofu";
}

/**
 * Resolve a caller-supplied path inside the working directory.
 * Anything that escapes the workdir is rejected instead of normalised.
 */
export function resolveInside(base: string, candidate: string): string {
  if (isAbsolute(candidate)) {
    throw new SafetyError(`Absolute paths are not allowed: ${candidate}`);
  }
  const target = resolve(base, candidate);
  const rel = relative(base, target);
  if (rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new SafetyError(`Path escapes the working directory: ${candidate}`);
  }
  return target;
}

export async function assertExists(path: string, what: string): Promise<void> {
  try {
    await access(path, constants.F_OK);
  } catch {
    throw new SafetyError(`${what} not found: ${path}`);
  }
}

export async function assertFile(path: string, what: string): Promise<void> {
  await assertExists(path, what);
  const s = await stat(path);
  if (!s.isFile()) throw new SafetyError(`${what} is not a file: ${path}`);
}

/** Flags that must never reach a non-interactive apply. */
const FORBIDDEN_APPLY_FLAGS = ["-auto-approve", "--auto-approve", "-destroy", "--destroy"];

export function assertApplyArgs(args: string[]): void {
  for (const flag of FORBIDDEN_APPLY_FLAGS) {
    if (args.includes(flag)) {
      throw new SafetyError(`Flag ${flag} is not accepted by this server`);
    }
  }
}

export async function runTofu(
  args: string[],
  options: { tool: string; timeoutMs?: number; note?: string } = { tool: "tofu" }
): Promise<RunResult> {
  const cwd = workdir();
  const timeoutMs = options.timeoutMs ?? Number(process.env.TOFU_MCP_TIMEOUT_MS ?? 300_000);
  const started = Date.now();

  return new Promise<RunResult>((resolvePromise, reject) => {
    const child = spawn(binary(), args, {
      cwd,
      env: { ...process.env, TF_IN_AUTOMATION: "1", TF_INPUT: "0" },
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new SafetyError(`Cannot start ${binary()}: ${error.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - started;
      const result: RunResult = {
        command: binary(),
        args,
        cwd,
        exitCode: code,
        stdout,
        stderr,
        durationMs,
        timedOut,
      };
      const entry: AuditEntry = {
        ts: new Date().toISOString(),
        tool: options.tool,
        args,
        cwd,
        exitCode: code,
        durationMs,
        outcome: code === 0 ? "ok" : "error",
        note: timedOut ? "timed out" : options.note,
      };
      void writeAudit(cwd, entry);
      resolvePromise(result);
    });
  });
}

export function summarise(result: RunResult): string {
  const head = `$ ${result.command} ${result.args.join(" ")}`;
  const tail = result.timedOut
    ? "\n[timed out]"
    : `\n[exit ${result.exitCode} in ${result.durationMs}ms]`;
  const out = result.stdout.trim();
  const err = result.stderr.trim();
  return [head, out && `\n${out}`, err && `\n--- stderr ---\n${err}`, tail]
    .filter(Boolean)
    .join("");
}

export { join };

import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface AuditEntry {
  ts: string;
  tool: string;
  args: string[];
  cwd: string;
  exitCode: number | null;
  durationMs: number;
  outcome: "ok" | "error" | "blocked";
  note?: string;
}

/**
 * Every invocation is appended as one JSON line. The log is intentionally
 * append-only and human readable: it is the evidence trail for a change
 * that reached a real environment.
 */
export async function writeAudit(workdir: string, entry: AuditEntry): Promise<void> {
  const target = process.env.TOFU_MCP_AUDIT_LOG ?? join(workdir, ".opentofu-mcp-audit.log");
  try {
    await mkdir(dirname(target), { recursive: true });
    await appendFile(target, JSON.stringify(entry) + "\n", "utf8");
  } catch {
    // Auditing must never break the tool call itself.
  }
}

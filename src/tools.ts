import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assertApplyArgs, assertFile, resolveInside, runTofu, summarise, workdir } from "./tofu.js";

type ToolResult = Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;

const MAX_OUTPUT = 40_000;

function clip(text: string): string {
  if (text.length <= MAX_OUTPUT) return text;
  return `${text.slice(0, MAX_OUTPUT)}\n\n[... truncated at ${MAX_OUTPUT} characters]`;
}

function ok(text: string) {
  return { content: [{ type: "text" as const, text: clip(text) }] };
}

function fail(text: string) {
  return { content: [{ type: "text" as const, text: clip(text) }], isError: true };
}

export function registerTools(server: McpServer): void {
  server.tool(
    "tofu_init",
    "Initialise the working directory, download providers and prepare the backend. Read-only with respect to infrastructure.",
    {
      upgrade: z.boolean().optional().describe("Pass -upgrade to refresh provider versions"),
      migrateState: z.boolean().optional().describe("Pass -migrate-state when the backend changed"),
    },
    async ({ upgrade, migrateState }): ToolResult => {
      const args = ["init", "-input=false", "-no-color"];
      if (upgrade) args.push("-upgrade");
      if (migrateState) args.push("-migrate-state");
      const result = await runTofu(args, { tool: "tofu_init" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_validate",
    "Static validation of the configuration. Does not touch state or providers.",
    {},
    async (): ToolResult => {
      const result = await runTofu(["validate", "-no-color"], { tool: "tofu_validate" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_fmt",
    "Format the configuration, or check formatting without writing (-check).",
    { check: z.boolean().optional().describe("Only report files that would change") },
    async ({ check }): ToolResult => {
      const args = ["fmt", "-recursive", "-no-color"];
      if (check) args.push("-check");
      const result = await runTofu(args, { tool: "tofu_fmt" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_plan",
    "Create an execution plan and optionally save it to a file. Never changes real infrastructure.",
    {
      out: z.string().optional().describe("Plan file to write, relative to the working directory"),
      varFile: z.string().optional().describe("Path to a .tfvars file, relative to the working directory"),
      destroy: z.boolean().optional().describe("Plan a destroy operation"),
      target: z.string().optional().describe("Restrict the plan to a single resource address"),
    },
    async ({ out, varFile, destroy, target }): ToolResult => {
      const args = ["plan", "-input=false", "-no-color"];
      if (out) args.push("-out", resolveInside(workdir(), out));
      if (varFile) args.push("-var-file", resolveInside(workdir(), varFile));
      if (destroy) args.push("-destroy");
      if (target) args.push("-target", target);
      const result = await runTofu(args, { tool: "tofu_plan" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_show",
    "Render a plan file (or the current state) as JSON or human-readable text.",
    {
      planFile: z.string().optional().describe("Plan file to inspect; omit to show the current state"),
      json: z.boolean().optional().describe("Return machine-readable JSON"),
    },
    async ({ planFile, json }): ToolResult => {
      const args = ["show", "-no-color"];
      if (json) args.push("-json");
      if (planFile) {
        const path = resolveInside(workdir(), planFile);
        await assertFile(path, "Plan file");
        args.push(path);
      }
      const result = await runTofu(args, { tool: "tofu_show" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_output",
    "Read the outputs of the current state.",
    { json: z.boolean().optional().describe("Return the raw JSON form") },
    async ({ json }): ToolResult => {
      const args = ["output", "-no-color"];
      if (json) args.push("-json");
      const result = await runTofu(args, { tool: "tofu_output" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_state_list",
    "List the resource addresses tracked in the current state.",
    {},
    async (): ToolResult => {
      const result = await runTofu(["state", "list", "-no-color"], { tool: "tofu_state_list" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );

  server.tool(
    "tofu_apply",
    "Apply a previously generated plan file. Requires confirm=\"APPLY\" and never accepts -auto-approve.",
    {
      planFile: z.string().describe("Plan file created by tofu_plan, relative to the working directory"),
      confirm: z.literal("APPLY").describe('Type APPLY to confirm that this plan is the one you reviewed'),
    },
    async ({ planFile }): ToolResult => {
      const path = resolveInside(workdir(), planFile);
      await assertFile(path, "Plan file");
      const args = ["apply", "-input=false", "-no-color", path];
      assertApplyArgs(args);
      const result = await runTofu(args, { tool: "tofu_apply", note: "plan applied" });
      return result.exitCode === 0 ? ok(summarise(result)) : fail(summarise(result));
    }
  );
}

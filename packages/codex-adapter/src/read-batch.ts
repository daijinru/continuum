import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { maskSecrets, type Context } from "../../agent-core/src/index.ts";
import type { DynamicToolSpec } from "../generated/v2/DynamicToolSpec.ts";
import type { Rpc } from "./rpc.ts";

export const readTool = {
  type: "function",
  name: "continuum_read",
  description:
    "Read up to 8 project text slices in one call. Use relative paths, inclusive line numbers or literal find terms (OR, around defaults to 2). Overlaps merge. Use refresh to repeat unchanged text.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["slices"],
    properties: {
      slices: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["path"],
          properties: {
            path: { type: "string" },
            start: { type: "integer" },
            end: { type: "integer" },
            find: { type: "array", items: { type: "string" } },
            around: { type: "integer" },
          },
        },
      },
      refresh: { type: "boolean" },
    },
  },
} satisfies DynamicToolSpec;

const line = z.number().int().min(1).max(4_194_304);
const batch = z
  .object({
    slices: z
      .array(
        z
          .object({
            path: z
              .string()
              .min(1)
              .max(500)
              .transform((p) => p.replace(/^\.\//, ""))
              .refine(
                (p) =>
                  !isAbsolute(p) &&
                  !p.includes(":") &&
                  !/[\\\0\r\n]/.test(p) &&
                  p.split("/").every((part) => part && !part.startsWith(".")),
              ),
            start: line.optional(),
            end: line.optional(),
            find: z.array(z.string().min(1).max(120)).min(1).max(8).optional(),
            around: z.number().int().min(0).max(16).optional(),
          })
          .strict()
          .refine((s) => !s.end || s.end >= (s.start ?? 1)),
      )
      .min(1)
      .max(8),
    refresh: z.boolean().optional(),
  })
  .strict();

type Slice = z.infer<typeof batch>["slices"][number];

// This function runs only inside Codex command/exec. Keep it self-contained
// so the packaged service can send the same fixed code as development.
// User paths and search strings travel separately as a single JSON argument.
function collectSlices() {
  const fs = process.getBuiltinModule("node:fs")!;
  const path = process.getBuiltinModule("node:path")!;
  const requests: Slice[] = JSON.parse(process.argv[1]);
  const files = new Map<string, Slice[]>();
  for (const s of requests)
    files.set(s.path, [...(files.get(s.path) ?? []), s]);
  const results = [];
  for (const [file, slices] of files) {
    try {
      const full = path.resolve(file);
      if (fs.realpathSync(full) !== full || !fs.lstatSync(full).isFile())
        throw Error();
      const fd = fs.openSync(
        full,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
      let text: string;
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > 4_194_304) throw Error();
        const bytes = Buffer.alloc(stat.size);
        if (
          fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length ||
          bytes.includes(0)
        )
          throw Error();
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } finally {
        fs.closeSync(fd);
      }
      if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(text)) throw Error();
      const lines = text.split(/\r?\n/);
      // Give each request its anchor before surrounding lines. Otherwise
      // a large first match can hide every later match in the same file.
      const selected = new Set<number>();
      const anchors = new Set<number>();
      let clipped = false;
      for (const s of slices) {
        const first = (s.start ?? 1) - 1,
          last = Math.min(lines.length, s.end ?? lines.length);
        const radius = s.find ? (s.around ?? 2) : 0;
        for (let i = first; i < last; i++) {
          if (s.find && !s.find.some((term) => lines[i].includes(term)))
            continue;
          if (s.find || i === first) anchors.add(i);
          for (
            let j = Math.max(first, i - radius);
            j <= Math.min(last - 1, i + radius);
            j++
          )
            selected.add(j);
          if (selected.size > 300) {
            clipped = true;
            break;
          }
        }
      }
      const shown: number[] = [];
      let room = Math.floor(3600 / files.size);
      for (const i of new Set([...anchors, ...selected])) {
        const row = i + 1 + ":" + lines[i];
        if (row.length > room) {
          clipped = true;
          continue;
        }
        shown.push(i);
        room -= row.length + 1;
      }
      const rows = shown
        .sort((a, b) => a - b)
        .map((i) => i + 1 + ":" + lines[i]);
      const omitted = [...anchors]
        .filter((i) => !shown.includes(i))
        .slice(0, 8)
        .map((i) => i + 1);
      results.push({ file, rows: rows.join("\n"), clipped, omitted });
    } catch {
      results.push({ file, error: true });
    }
  }
  process.stdout.write(JSON.stringify(results));
}

function reply(text: string, success = false) {
  return { success, contentItems: [{ type: "inputText", text }] };
}

export class BatchReader {
  private seen = new Map<string, string>();
  private calls = new Set<string>();
  private stopped = false;
  private generation = 0;
  reset() {
    this.seen.clear();
    this.generation++;
  }
  stop() {
    this.stopped = true;
    this.reset();
  }

  async read(rpc: Pick<Rpc, "call">, c: Context, id: string, args: unknown) {
    const parsed = batch.safeParse(args);
    if (!parsed.success)
      return reply(
        "Use 1–8 relative project paths, valid ranges or literal search terms.",
      );
    if (!id || this.calls.has(id) || this.stopped || c.withdrawalRequested?.())
      return reply("Read unavailable.");
    this.calls.add(id);
    const { slices, refresh } = parsed.data;
    const generation = this.generation;
    try {
      const result = await rpc.call("command/exec", {
        command: [
          process.execPath,
          "-e",
          "(" + collectSlices.toString() + ")()",
          "--",
          JSON.stringify(slices),
        ],
        cwd: c.workspace,
        env: { NODE_OPTIONS: null },
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        outputBytesCap: 65536,
        timeoutMs: 8000,
      });
      if (result.exitCode !== 0 || this.stopped || c.withdrawalRequested?.())
        return reply("Read unavailable.");
      const files: {
        file: string;
        rows?: string;
        clipped?: boolean;
        omitted?: number[];
        error?: boolean;
      }[] = JSON.parse(result.stdout);
      let reused = 0;
      const output = files.map(({ file, rows, clipped, error, omitted }) => {
        const missing = omitted?.length
          ? " Missing anchors: " + omitted.join(",")
          : "";
        if (error)
          return (
            file + " [unavailable: use a regular project text file up to 4 MiB]"
          );
        if (!rows)
          return (
            file +
            (clipped
              ? " [line too long, narrow the selection]" + missing
              : " [no matching lines]")
          );
        const hash = createHash("sha256").update(rows).digest("hex");
        const repeat =
          !refresh &&
          !clipped &&
          generation === this.generation &&
          this.seen.get(file) === hash;
        if (!clipped && generation === this.generation)
          this.seen.set(file, hash);
        if (repeat) {
          reused++;
          return (
            file + " [unchanged from previous excerpt, refresh=true to repeat]"
          );
        }
        return (
          file +
          "\n" +
          rows +
          (clipped
            ? "\n[excerpt truncated, request missing ranges]" + missing
            : "")
        );
      });
      const unavailable = files.filter((f) => f.error).length;
      c.emit({
        key: "read:" + id,
        type: "team.activity",
        title:
          "已查阅 " +
          (files.length - unavailable) +
          " 个文件的片段" +
          (unavailable ? "，" + unavailable + " 个不可用" : ""),
        data: {
          readBatch: true,
          slices: slices.length,
          files: files.length,
          reused,
          unavailable,
          clipped: files.filter((f) => f.clipped).length,
        },
      });
      return reply(
        maskSecrets(output.join("\n")),
        files.every((f) => !f.error),
      );
    } catch {
      return reply("Read unavailable. Use the standard sandbox tools.");
    }
  }
}

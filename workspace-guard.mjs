import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

const allowed = new Set(process.env.AGENTCOMM_ALLOW_WRITE === "1" ? ["read", "edit", "write", "bash"] : ["read"]);

export default function (pi) {
  pi.on("tool_call", async event => {
    if (!allowed.has(event.toolName)) {
      return { block: true, reason: `Tool ${event.toolName} is not allowed by the project-mail listener` };
    }

    const candidates = [];
    if (typeof event.input.path === "string") candidates.push(event.input.path);
    for (const key of ["moveTo", "rename", "cwd", "output"]) {
      if (typeof event.input[key] === "string") candidates.push(event.input[key]);
    }
    if (Array.isArray(event.input.edits)) {
      for (const edit of event.input.edits) {
        if (typeof edit?.path === "string") candidates.push(edit.path);
        if (typeof edit?.rename === "string") candidates.push(edit.rename);
      }
    }
    if (event.toolName === "edit" && candidates.length === 0 && typeof event.input.input === "string") {
      for (const match of event.input.input.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+?)\s*$/gm)) {
        candidates.push(match[1]);
      }
      for (const match of event.input.input.matchAll(/^(?:---|\+\+\+) [ab]\/([^\r\n]+)$/gm)) {
        if (match[1] !== "/dev/null") candidates.push(match[1]);
      }
    }
    if (candidates.length === 0) {
      return { block: true, reason: "Tool call does not identify a workspace path" };
    }

    try {
      const root = await realpath(process.env.AGENTCOMM_WORKSPACE || process.cwd());
      for (const raw of candidates) {
        const checked = await resolveWithin(root, raw);
        if (!checked.ok) return { block: true, reason: checked.reason };
      }
    } catch (error) {
      return { block: true, reason: `Workspace path check failed: ${error.message}` };
    }
    return undefined;
  });
}

async function resolveWithin(root, raw) {
  if (typeof raw !== "string" || raw.trim() !== raw || raw.length === 0 || raw.includes("\0")) {
    return { ok: false, reason: "Invalid workspace path" };
  }

  const absolute = path.isAbsolute(raw) || path.win32.isAbsolute(raw);
  const drivePath = /^[A-Za-z]:[\\/]/.test(raw);
  if (raw.includes(":") && !drivePath) return { ok: false, reason: "URI and alternate-stream paths are not allowed" };
  if (!absolute && raw.split(/[\\/]+/).includes("..")) {
    return { ok: false, reason: "Parent-directory traversal is not allowed" };
  }

  let candidate = absolute ? path.resolve(raw) : path.resolve(root, raw);
  if (!isWithin(root, candidate)) return { ok: false, reason: "Path is outside the configured workspace" };

  const suffix = [];
  while (true) {
    try {
      candidate = path.join(await realpath(candidate), ...suffix);
      break;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      const stat = await lstat(candidate).catch(() => undefined);
      if (stat?.isSymbolicLink()) throw new Error("Unresolvable symlink paths are not allowed");
      const parent = path.dirname(candidate);
      if (parent === candidate) throw error;
      suffix.unshift(path.basename(candidate));
      candidate = parent;
    }
  }

  return isWithin(root, candidate)
    ? { ok: true }
    : { ok: false, reason: "Resolved path is outside the configured workspace" };
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

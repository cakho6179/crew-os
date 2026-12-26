import { spawn } from "node:child_process";

const isWin = process.platform === "win32";

const processes = [
  {
    name: "api",
    color: "\x1b[36m",
    command: "pnpm run dev:api",
  },
  {
    name: "web",
    color: "\x1b[33m",
    command: "pnpm run dev:web",
  },
];

const reset = "\x1b[0m";
const children = [];
let shuttingDown = false;

function prefixStream(stream, name, color, writer) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.length > 0) {
        writer.write(`${color}[${name}]${reset} ${line}\n`);
      }
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      writer.write(`${color}[${name}]${reset} ${buffer}\n`);
    }
  });
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (isWin) {
    spawn(`taskkill /pid ${child.pid} /T /F`, {
      shell: true,
      stdio: "ignore",
    });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited process.
      }
    }
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killTree(child);
  }
  setTimeout(() => process.exit(exitCode), 250).unref();
}

for (const proc of processes) {
  const child = spawn(proc.command, {
    shell: true,
    detached: !isWin,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env },
  });
  children.push(child);
  if (child.stdout) prefixStream(child.stdout, proc.name, proc.color, process.stdout);
  if (child.stderr) prefixStream(child.stderr, proc.name, proc.color, process.stderr);
  child.on("exit", (code) => {
    if (!shuttingDown && code !== 0 && code !== null) {
      console.error(`[dev] ${proc.name} exited with code ${code}`);
      shutdown(code);
    }
  });
}

console.log("[dev] CrewOS API (:4101) and Web (:5101) starting. Press Ctrl+C to stop.");
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

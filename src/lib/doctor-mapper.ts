import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function resolvePythonExecutable(): string {
  const winVenv = path.join(process.cwd(), "collector", ".venv", "Scripts", "python.exe");
  const unixVenv = path.join(process.cwd(), "collector", ".venv", "bin", "python");
  if (fs.existsSync(winVenv)) return winVenv;
  if (fs.existsSync(unixVenv)) return unixVenv;
  return "python";
}

async function execPythonCollector(args: string[]): Promise<{
  ok: boolean;
  summary?: Record<string, unknown>;
  error?: string;
}> {
  const pythonExe = resolvePythonExecutable();
  try {
    const { stdout } = await execFileAsync(pythonExe, ["-m", "collector.pipeline", ...args], {
      cwd: process.cwd(),
      timeout: 28000,
    });
    const parsed = JSON.parse(stdout.trim());
    return { ok: true, summary: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Collector execution failed",
    };
  }
}

export async function runPythonCollector(city: string, specialty: string) {
  return execPythonCollector(["--city", city, "--specialty", specialty]);
}

export async function runPythonDoctorSearch(query: string, city: string) {
  return execPythonCollector(["search", "--query", query, "--city", city]);
}

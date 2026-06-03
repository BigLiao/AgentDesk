import { execFile } from "node:child_process";

export interface SystemIdleSample {
  idleMs?: number;
  supported: boolean;
  error?: string;
}

export async function readSystemIdle(): Promise<SystemIdleSample> {
  if (process.platform === "darwin") return readMacSystemIdle();
  if (process.platform === "linux") return readLinuxSystemIdle();
  return { supported: false, error: `Unsupported platform: ${process.platform}` };
}

async function readMacSystemIdle(): Promise<SystemIdleSample> {
  try {
    const output = await execText("ioreg", ["-c", "IOHIDSystem", "-r", "-d", "1"]);
    const match = output.match(/"HIDIdleTime"\s*=\s*(\d+)/);
    if (!match) return { supported: false, error: "HIDIdleTime not found" };
    return { supported: true, idleMs: Math.floor(Number(match[1]) / 1_000_000) };
  } catch (error) {
    return { supported: false, error: errorMessage(error) };
  }
}

async function readLinuxSystemIdle(): Promise<SystemIdleSample> {
  try {
    const output = await execText("xprintidle", []);
    const idleMs = Number.parseInt(output.trim(), 10);
    if (!Number.isFinite(idleMs)) return { supported: false, error: "xprintidle output is invalid" };
    return { supported: true, idleMs };
  } catch (error) {
    return { supported: false, error: `xprintidle unavailable: ${errorMessage(error)}` };
  }
}

function execText(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 1500, maxBuffer: 256 * 1024 }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

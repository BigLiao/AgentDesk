import crypto from "node:crypto";

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

const OSC_PATTERN =
  // eslint-disable-next-line no-control-regex
  /\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;

export function id(prefix = ""): string {
  const value = crypto.randomBytes(12).toString("hex");
  return prefix ? `${prefix}_${value}` : value;
}

export function token(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function now(): number {
  return Date.now();
}

export function stripAnsi(input: string): string {
  return input.replace(OSC_PATTERN, "").replace(ANSI_PATTERN, "");
}

export function truncate(input: string, max = 500): string {
  if (input.length <= max) return input;
  return `${input.slice(0, Math.max(0, max - 1))}…`;
}

export function coercePort(value: string | number | undefined, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(value || "", 10);
  if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) return parsed;
  return fallback;
}

export function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "y", "on"].includes(value.toLowerCase());
}

export function jsonBody<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}


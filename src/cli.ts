#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { dashboardUrl } from "./config";
import type { AgentDeskApp } from "./app";
import type { AgentDeskConfig } from "./types";
import { runAgentWorker } from "./worker";

type CliMode = "server" | "worker";

interface CliOptions {
  mode: CliMode;
  host?: string;
  port?: number;
  publicBaseUrl?: string;
  authToken?: string;
  dataDir?: string;
  serverUrl?: string;
  name?: string;
  cwd?: string;
  shell?: string;
  nodeName?: string;
  command?: string;
  commandArgs?: string[];
}

interface ServerInfo {
  version: number;
  localUrl: string;
  publicBaseUrl: string;
  token: string;
  dataDir: string;
  updatedAt: number;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { mode: "worker" };
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--host") {
      options.host = argv[++i];
    } else if (arg === "--port") {
      options.port = Number.parseInt(argv[++i] || "", 10);
    } else if (arg === "--public-base-url") {
      options.publicBaseUrl = argv[++i];
    } else if (arg === "--token") {
      options.authToken = argv[++i];
    } else if (arg === "--data-dir") {
      options.dataDir = argv[++i];
    } else if (arg === "--server-url" || arg === "--server") {
      options.serverUrl = argv[++i];
    } else if (arg === "--name") {
      options.name = argv[++i];
    } else if (arg === "--cwd") {
      options.cwd = argv[++i];
    } else if (arg === "--shell") {
      options.shell = argv[++i];
    } else if (arg === "--node-name") {
      options.nodeName = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      rest.push(arg);
    }
  }

  if (rest[0] === "server" || rest[0] === "master") {
    options.mode = "server";
    rest.shift();
  } else if (rest[0] === "worker") {
    options.mode = "worker";
    rest.shift();
  }

  if (options.mode === "worker") {
    if (rest[0] === "run") {
      if (rest.length < 2) throw new Error("Missing command after `run`.");
      options.command = rest[1];
      options.commandArgs = rest.slice(2);
    } else if (rest.length) {
      throw new Error(`Unknown command: ${rest.join(" ")}`);
    }
  } else if (rest.length) {
    throw new Error(`Unknown server arguments: ${rest.join(" ")}`);
  }

  return options;
}

function printHelp(): void {
  process.stdout.write(`AgentDesk

Usage:
  agentdesk server [options]
  agentdesk [worker options]
  agentdesk run <command> [...args]

Server options:
  --host <host>              HTTP bind host (default: 127.0.0.1)
  --port <port>              HTTP port (default: 17321)
  --public-base-url <url>    URL used in notifications and printed links
  --token <token>            Dashboard/API/worker token
  --data-dir <path>          Directory for SQLite state and server.json

Worker options:
  --server-url <url>         Master URL. Defaults to .agentdesk/server.json.
  --token <token>            Master token. Defaults to server.json or AGENTDESK_TOKEN.
  --data-dir <path>          Directory used to find server.json
  --name <name>              Session display name
  --cwd <path>               Session working directory
  --shell <path>             Shell path for default mode
  --node-name <name>         Worker node name shown in Dashboard

Environment:
  AGENTDESK_SERVER_URL points workers at a master.
  AGENTDESK_USER_IDLE_SECONDS sets the worker user-inactive threshold (default: 600).
  AGENTDESK_WECOM_WEBHOOK_URL or WECOM_WEBHOOK_URL enables WeCom notifications.
  AGENTDESK_TOKEN overrides the persisted workspace token in server.json.
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === "server") {
    await runServer(args);
    return;
  }

  const connection = resolveWorkerConnection(args);
  process.stderr.write(`AgentDesk worker connecting to ${connection.serverUrl}\n`);
  const exitCode = await runAgentWorker({
    serverUrl: connection.serverUrl,
    token: connection.token,
    name: args.name,
    cwd: args.cwd,
    shell: args.shell,
    nodeName: args.nodeName,
    command: args.command,
    args: args.commandArgs,
    cols: process.stdout.columns || 100,
    rows: process.stdout.rows || 30,
  });
  process.exitCode = exitCode;
}

async function runServer(args: CliOptions): Promise<void> {
  const { AgentDeskApp } = await import("./app");
  const dataDir = resolveDataDir(args.dataDir);
  const saved = readServerInfo(dataDir);
  const authToken = args.authToken || process.env.AGENTDESK_TOKEN || saved?.token;
  const app = new AgentDeskApp({
    host: args.host,
    port: args.port,
    publicBaseUrl: args.publicBaseUrl,
    authToken,
    dataDir,
    defaultShell: args.shell,
  });

  await app.start();
  const info = writeServerInfo(app.config);

  process.stderr.write("\nAgentDesk master started\n");
  process.stderr.write(`Dashboard: ${dashboardUrl(app.config)}\n`);
  process.stderr.write(`Worker auto-connect file: ${serverInfoPath(app.config.dataDir)}\n`);
  process.stderr.write(`Worker command: agentdesk --server-url ${info.localUrl} --token ${app.config.authToken}\n\n`);

  await waitForShutdown(app);
}

function resolveWorkerConnection(args: CliOptions): { serverUrl: string; token: string } {
  const dataDir = resolveDataDir(args.dataDir);
  const saved = readServerInfo(dataDir);
  const host = args.host || process.env.AGENTDESK_HOST || "127.0.0.1";
  const port = validPort(args.port) || validPort(process.env.AGENTDESK_PORT) || 17321;
  const fallbackUrl = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
  const serverUrl =
    args.serverUrl ||
    process.env.AGENTDESK_SERVER_URL ||
    saved?.localUrl ||
    saved?.publicBaseUrl ||
    fallbackUrl;
  const token = args.authToken || process.env.AGENTDESK_TOKEN || saved?.token || "";

  if (!token) {
    throw new Error(
      "Missing AgentDesk token. Start `agentdesk server` in this workspace or pass `--token`.",
    );
  }

  return { serverUrl, token };
}

function waitForShutdown(app: AgentDeskApp): Promise<void> {
  return new Promise((resolve) => {
    let stopping = false;
    const shutdown = (signal: NodeJS.Signals) => {
      if (stopping) return;
      stopping = true;
      process.stderr.write(`\nAgentDesk master stopping (${signal})\n`);
      void app.stop().finally(resolve);
    };
    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
  });
}

function writeServerInfo(config: AgentDeskConfig): ServerInfo {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const info: ServerInfo = {
    version: 1,
    localUrl: localBaseUrl(config),
    publicBaseUrl: config.publicBaseUrl,
    token: config.authToken,
    dataDir: config.dataDir,
    updatedAt: Date.now(),
  };
  const filePath = serverInfoPath(config.dataDir);
  fs.writeFileSync(filePath, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best effort on filesystems that do not support POSIX permissions.
  }
  return info;
}

function readServerInfo(dataDir: string): ServerInfo | undefined {
  try {
    const raw = fs.readFileSync(serverInfoPath(dataDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<ServerInfo>;
    if (!parsed.localUrl && !parsed.publicBaseUrl) return undefined;
    if (!parsed.token) return undefined;
    return {
      version: parsed.version || 1,
      localUrl: parsed.localUrl || parsed.publicBaseUrl || "",
      publicBaseUrl: parsed.publicBaseUrl || parsed.localUrl || "",
      token: parsed.token,
      dataDir: parsed.dataDir || dataDir,
      updatedAt: parsed.updatedAt || 0,
    };
  } catch {
    return undefined;
  }
}

function serverInfoPath(dataDir: string): string {
  return path.join(dataDir, "server.json");
}

function resolveDataDir(dataDir?: string): string {
  return dataDir || process.env.AGENTDESK_DATA_DIR || path.join(process.cwd(), ".agentdesk");
}

function localBaseUrl(config: AgentDeskConfig): string {
  const host = config.host === "0.0.0.0" ? "127.0.0.1" : config.host;
  return `http://${host}:${config.port}`;
}

function validPort(value: string | number | undefined): number | undefined {
  const parsed = typeof value === "number" ? value : Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 65536 ? parsed : undefined;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exit(1);
});

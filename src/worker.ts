import os from "node:os";
import path from "node:path";
import * as pty from "node-pty";
import { WebSocket, type RawData } from "ws";
import { readSystemIdle } from "./systemIdle";
import type { EventSource, SessionInfo, UserActivityState, UserActivityStatus } from "./types";
import { id, jsonBody, now } from "./util";

export interface AgentWorkerOptions {
  serverUrl: string;
  token: string;
  name?: string;
  cwd?: string;
  shell?: string;
  command?: string;
  args?: string[];
  cols?: number;
  rows?: number;
  nodeName?: string;
  userIdleThresholdMs?: number;
  activityReportIntervalMs?: number;
}

interface MasterMessage {
  type?: string;
  sessionId?: string;
  data?: string;
  cols?: number;
  rows?: number;
}

export async function runAgentWorker(options: AgentWorkerOptions): Promise<number> {
  const cwd = path.resolve(options.cwd || process.cwd());
  const shell = options.shell || process.env.SHELL || "/bin/zsh";
  const command = options.command || shell;
  const args = options.args || [];
  const nodeName = options.nodeName || os.hostname();
  let cols = options.cols || process.stdout.columns || 100;
  let rows = options.rows || process.stdout.rows || 30;
  const createdAt = now();
  const userIdleThresholdMs =
    options.userIdleThresholdMs ?? secondsEnv("AGENTDESK_USER_IDLE_SECONDS", 600) * 1000;
  const activityReportIntervalMs = options.activityReportIntervalMs ?? 15_000;
  let lastTerminalInputAt = createdAt;
  let inactiveSince: number | undefined;
  let lastKnownSystemIdleMs: number | undefined;
  let lastReportedActivityStatus: UserActivityStatus | undefined;
  let lastActivityReportAt = 0;
  let session: SessionInfo = {
    id: id("ses"),
    name: options.name || `${path.basename(cwd) || "session"}@${nodeName.split(".")[0]}`,
    cwd,
    shell,
    command: [command, ...args].join(" "),
    origin: "remote",
    nodeName,
    status: "starting",
    createdAt,
    updatedAt: createdAt,
    lastActivityAt: createdAt,
    muteNotifications: false,
    cols,
    rows,
    userActivity: {
      status: "active",
      terminalIdleMs: 0,
      thresholdMs: userIdleThresholdMs,
      updatedAt: createdAt,
    },
  };

  const initialSocket = await openAgentSocket(options.serverUrl, options.token);
  let ptyProcess: pty.IPty;
  try {
    ptyProcess = pty.spawn(command, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        AGENTDESK_SESSION_ID: session.id,
        AGENTDESK_MASTER_URL: options.serverUrl,
      },
    });
  } catch (error) {
    initialSocket.close();
    throw error;
  }

  return new Promise<number>((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    const wasRaw = stdin.isTTY ? stdin.isRaw : false;
    const pending: string[] = [];
    let ws: WebSocket | undefined;
    let reconnectTimer: NodeJS.Timeout | undefined;
    let activityTimer: NodeJS.Timeout | undefined;
    let activityReportRunning = false;
    let exiting = false;
    let settled = false;

    const refreshSession = (status: SessionInfo["status"] = "running") => {
      const timestamp = now();
      session = {
        ...session,
        status,
        cols,
        rows,
        updatedAt: timestamp,
        lastActivityAt: timestamp,
      };
      return session;
    };

    const restoreTerminal = () => {
      if (stdin.isTTY) stdin.setRawMode(wasRaw);
      stdin.pause();
    };

    const send = (payload: unknown) => {
      const text = JSON.stringify(payload);
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(text);
        return;
      }
      pending.push(text);
      if (pending.length > 1000) pending.shift();
    };

    const flushPending = (socket: WebSocket) => {
      while (pending.length && socket.readyState === WebSocket.OPEN) {
        socket.send(pending.shift() as string);
      }
    };

    const sendUserActivity = (activity: UserActivityState) => {
      session = {
        ...session,
        userActivity: activity,
        updatedAt: activity.updatedAt,
      };
      lastReportedActivityStatus = activity.status;
      lastActivityReportAt = activity.updatedAt;
      send({ type: "user_activity", sessionId: session.id, activity });
    };

    const inspectUserActivity = async (): Promise<UserActivityState> => {
      const timestamp = now();
      const terminalIdleMs = Math.max(0, timestamp - lastTerminalInputAt);
      if (terminalIdleMs < userIdleThresholdMs) {
        inactiveSince = undefined;
        return {
          status: "active",
          terminalIdleMs,
          systemIdleMs: lastKnownSystemIdleMs,
          thresholdMs: userIdleThresholdMs,
          updatedAt: timestamp,
        };
      }

      const sample = await readSystemIdle();
      if (sample.idleMs !== undefined) lastKnownSystemIdleMs = sample.idleMs;
      if (sample.idleMs === undefined) {
        inactiveSince = undefined;
        return {
          status: "unknown",
          terminalIdleMs,
          thresholdMs: userIdleThresholdMs,
          updatedAt: timestamp,
          reason: sample.error || "System idle is unavailable",
        };
      }

      if (sample.idleMs >= userIdleThresholdMs) {
        inactiveSince ??= timestamp;
        return {
          status: "inactive",
          terminalIdleMs,
          systemIdleMs: sample.idleMs,
          thresholdMs: userIdleThresholdMs,
          inactiveSince,
          updatedAt: timestamp,
          reason: "Terminal and system idle exceeded threshold",
        };
      }

      inactiveSince = undefined;
      return {
        status: "active",
        terminalIdleMs,
        systemIdleMs: sample.idleMs,
        thresholdMs: userIdleThresholdMs,
        updatedAt: timestamp,
      };
    };

    const reportUserActivity = async () => {
      if (activityReportRunning || exiting) return;
      activityReportRunning = true;
      try {
        const activity = await inspectUserActivity();
        if (!exiting) sendUserActivity(activity);
      } finally {
        activityReportRunning = false;
      }
    };

    const markTerminalInput = () => {
      const timestamp = now();
      lastTerminalInputAt = timestamp;
      inactiveSince = undefined;
      if (
        lastReportedActivityStatus !== "active" ||
        timestamp - lastActivityReportAt >= 60_000
      ) {
        sendUserActivity({
          status: "active",
          terminalIdleMs: 0,
          systemIdleMs: lastKnownSystemIdleMs,
          thresholdMs: userIdleThresholdMs,
          updatedAt: timestamp,
        });
      }
    };

    const register = (socket: WebSocket) => {
      socket.send(JSON.stringify({ type: "register", session: refreshSession("running") }));
      flushPending(socket);
    };

    const connectAgain = () => {
      if (exiting || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        openAgentSocket(options.serverUrl, options.token)
          .then(bindSocket)
          .catch(() => connectAgain());
      }, 2000);
    };

    const bindSocket = (socket: WebSocket) => {
      ws = socket;
      socket.on("message", (raw) => {
        const message = jsonBody<MasterMessage>(rawToString(raw), {});
        if (message.sessionId && message.sessionId !== session.id) return;
        if (message.type === "input" && typeof message.data === "string") {
          markTerminalInput();
          ptyProcess.write(message.data);
        } else if (
          message.type === "resize" &&
          typeof message.cols === "number" &&
          typeof message.rows === "number"
        ) {
          cols = Math.max(20, Math.floor(message.cols));
          rows = Math.max(10, Math.floor(message.rows));
          ptyProcess.resize(cols, rows);
        } else if (message.type === "kill") {
          ptyProcess.kill();
        }
      });
      socket.on("close", () => {
        if (ws === socket) ws = undefined;
        connectAgain();
      });
      socket.on("error", () => undefined);
      register(socket);
    };

    const resize = () => {
      if (!stdout.isTTY || exiting) return;
      cols = stdout.columns || cols;
      rows = stdout.rows || rows;
      ptyProcess.resize(cols, rows);
      send({ type: "resize", sessionId: session.id, cols, rows });
    };

    const onInput = (chunk: Buffer) => {
      const data = chunk.toString("utf8");
      markTerminalInput();
      ptyProcess.write(data);
      send({
        type: "input",
        sessionId: session.id,
        data,
        source: "local_terminal" satisfies EventSource,
      });
    };

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      exiting = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (activityTimer) clearInterval(activityTimer);
      restoreTerminal();
      process.off("SIGWINCH", resize);
      process.off("SIGTERM", terminate);
      process.off("SIGINT", terminate);
      send({ type: "exit", sessionId: session.id, exitCode });
      if (ws?.readyState === WebSocket.OPEN) ws.close();
      resolve(exitCode);
    };

    function terminate(): void {
      if (exiting) return;
      exiting = true;
      ptyProcess.kill();
    }

    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onInput);
    process.on("SIGWINCH", resize);
    process.on("SIGTERM", terminate);
    process.on("SIGINT", terminate);
    activityTimer = setInterval(() => void reportUserActivity(), activityReportIntervalMs);
    activityTimer.unref();

    ptyProcess.onData((data) => {
      stdout.write(data);
      send({ type: "output", sessionId: session.id, data, cols, rows });
    });

    ptyProcess.onExit(({ exitCode }) => {
      stdin.off("data", onInput);
      finish(exitCode ?? 0);
    });

    bindSocket(initialSocket);
    resize();
  });
}

export function agentWebSocketUrl(serverUrl: string, token: string): string {
  const url = new URL(normalizeServerUrl(serverUrl));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws/agents";
  url.search = "";
  if (token) url.searchParams.set("token", token);
  return url.toString();
}

function openAgentSocket(serverUrl: string, token: string): Promise<WebSocket> {
  const ws = new WebSocket(agentWebSocketUrl(serverUrl, token), {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      ws.close();
      reject(new Error(`Timed out connecting to AgentDesk master at ${serverUrl}`));
    }, 10_000);

    const cleanup = () => {
      clearTimeout(timer);
      ws.off("open", onOpen);
      ws.off("error", onError);
      ws.off("close", onClose);
    };
    const onOpen = () => {
      cleanup();
      resolve(ws);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error(`Connection to AgentDesk master closed before opening: ${serverUrl}`));
    };

    ws.once("open", onOpen);
    ws.once("error", onError);
    ws.once("close", onClose);
  });
}

function normalizeServerUrl(input: string): string {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : `http://${input}`;
}

function secondsEnv(name: string, fallback: number): number {
  const parsed = Number.parseFloat(process.env[name] || "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function rawToString(raw: RawData): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  return raw.toString("utf8");
}

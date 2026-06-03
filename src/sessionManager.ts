import os from "node:os";
import path from "node:path";
import { EventBus } from "./eventBus";
import * as pty from "node-pty";
import { ScreenBuffer } from "./screenBuffer";
import { Storage } from "./storage";
import type {
  EventSource,
  ScreenSnapshot,
  SessionInfo,
  SessionStatus,
  UserActivityState,
} from "./types";
import { id, now, stripAnsi } from "./util";

export interface CreateSessionOptions {
  name?: string;
  cwd?: string;
  shell?: string;
  command?: string;
  args?: string[];
  cols?: number;
  rows?: number;
}

export interface RemoteController {
  id: string;
  send(payload: unknown): boolean;
}

interface ManagedSession {
  info: SessionInfo;
  ptyProcess?: pty.IPty;
  remote?: RemoteController;
  buffer: ScreenBuffer;
}

export class SessionManager {
  private readonly sessions = new Map<string, ManagedSession>();

  constructor(
    private readonly storage: Storage,
    private readonly bus: EventBus,
    private readonly defaultShell: string,
  ) {}

  createSession(options: CreateSessionOptions = {}): SessionInfo {
    const cwd = path.resolve(options.cwd || process.cwd());
    const shell = options.shell || this.defaultShell;
    const command = options.command || shell;
    const args = options.args || [];
    const createdAt = now();
    const cols = options.cols || process.stdout.columns || 100;
    const rows = options.rows || process.stdout.rows || 30;
    const sessionId = id("ses");
    const name = options.name || path.basename(cwd) || "agentdesk";

    const info: SessionInfo = {
      id: sessionId,
      name,
      cwd,
      shell,
      command: [command, ...args].join(" "),
      origin: "local",
      status: "starting",
      createdAt,
      updatedAt: createdAt,
      lastActivityAt: createdAt,
      muteNotifications: false,
      cols,
      rows,
    };

    const ptyProcess = pty.spawn(command, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        AGENTDESK_SESSION_ID: sessionId,
      },
    });

    const managed: ManagedSession = {
      info,
      ptyProcess,
      buffer: new ScreenBuffer(1000, cols),
    };
    this.sessions.set(sessionId, managed);
    this.storage.saveSession(info);
    this.storage.insertEvent({
      sessionId,
      type: "session.created",
      source: "system",
      rawText: "",
      plainText: "",
    });
    this.bus.emit("session.created", info);

    this.setStatus(sessionId, "running");

    ptyProcess.onData((data) => this.handleOutput(sessionId, data));
    ptyProcess.onExit(({ exitCode }) => this.markExited(sessionId, exitCode));

    return info;
  }

  listSessions(): SessionInfo[] {
    return [...this.sessions.values()].map((session) => session.info);
  }

  getSession(sessionId: string): SessionInfo | undefined {
    return this.sessions.get(sessionId)?.info;
  }

  getSnapshot(sessionId: string): ScreenSnapshot | undefined {
    return this.storage.getSnapshot(sessionId);
  }

  registerRemoteSession(info: SessionInfo, remote: RemoteController): SessionInfo {
    const timestamp = now();
    const existing = this.sessions.get(info.id);
    const sessionInfo: SessionInfo = {
      ...existing?.info,
      ...info,
      origin: "remote",
      agentId: remote.id,
      status: info.status === "starting" ? "running" : info.status,
      createdAt: existing?.info.createdAt || info.createdAt || timestamp,
      updatedAt: timestamp,
      lastActivityAt: timestamp,
      muteNotifications: existing?.info.muteNotifications ?? info.muteNotifications ?? false,
      currentReason: undefined,
      userActivity: info.userActivity || existing?.info.userActivity,
    };
    const managed: ManagedSession = {
      info: sessionInfo,
      remote,
      buffer: existing?.buffer || new ScreenBuffer(1000, sessionInfo.cols),
    };
    this.sessions.set(sessionInfo.id, managed);
    this.storage.saveSession(sessionInfo);
    if (!existing) {
      this.storage.insertEvent({
        sessionId: sessionInfo.id,
        type: "session.created",
        source: "system",
        rawText: "",
        plainText: "",
      });
      this.bus.emit("session.created", sessionInfo);
    }
    this.bus.emit("session.status_changed", sessionInfo);
    return sessionInfo;
  }

  handleRemoteOutput(sessionId: string, data: string, cols?: number, rows?: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (cols && rows && (session.info.cols !== cols || session.info.rows !== rows)) {
      session.info = { ...session.info, cols, rows };
    }
    this.handleOutput(sessionId, data);
  }

  handleRemoteInput(sessionId: string, data: string, source: EventSource): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.recordInput(session, data, source);
  }

  handleRemoteResize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.info = { ...session.info, cols, rows, updatedAt: now() };
    this.storage.saveSession(session.info);
    this.storage.insertEvent({
      sessionId,
      type: "pty.resize",
      source: "system",
      rawText: "",
      plainText: "",
    });
    this.bus.emit("session.status_changed", session.info);
  }

  handleRemoteExit(sessionId: string, exitCode: number): void {
    this.markExited(sessionId, exitCode);
  }

  updateUserActivity(sessionId: string, activity: UserActivityState): SessionInfo | undefined {
    const session = this.sessions.get(sessionId);
    if (!session || session.info.status === "exited") return session?.info;
    session.info = {
      ...session.info,
      userActivity: activity,
      updatedAt: activity.updatedAt,
    };
    this.storage.saveSession(session.info);
    this.bus.emit("session.status_changed", session.info);
    return session.info;
  }

  detachRemote(remoteId: string): void {
    for (const session of this.sessions.values()) {
      if (session.remote?.id !== remoteId || session.info.status === "exited") continue;
      session.remote = undefined;
      session.info = {
        ...session.info,
        status: "error",
        currentReason: "Terminal agent disconnected",
        updatedAt: now(),
      };
      this.storage.saveSession(session.info);
      this.bus.emit("session.status_changed", session.info);
    }
  }

  write(sessionId: string, data: string, source: EventSource): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.info.status === "exited") return false;

    if (session.ptyProcess) {
      session.ptyProcess.write(data);
    } else if (session.remote) {
      const sent = session.remote.send({ type: "input", sessionId, data });
      if (!sent) return false;
    } else {
      return false;
    }
    this.recordInput(session, data, source);
    return true;
  }

  resize(sessionId: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.info.status === "exited") return false;
    if (session.ptyProcess) {
      session.ptyProcess.resize(cols, rows);
    } else if (session.remote) {
      session.remote.send({ type: "resize", sessionId, cols, rows });
    } else {
      return false;
    }
    session.info = { ...session.info, cols, rows, updatedAt: now() };
    this.storage.saveSession(session.info);
    this.storage.insertEvent({
      sessionId,
      type: "pty.resize",
      source: "system",
      rawText: "",
      plainText: "",
    });
    this.bus.emit("session.status_changed", session.info);
    return true;
  }

  setMute(sessionId: string, muted: boolean): SessionInfo | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    session.info = { ...session.info, muteNotifications: muted, updatedAt: now() };
    this.storage.saveSession(session.info);
    this.bus.emit("session.status_changed", session.info);
    return session.info;
  }

  setStatus(sessionId: string, status: SessionStatus, reason?: string): SessionInfo | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    if (session.info.status === "exited") return session.info;
    session.info = {
      ...session.info,
      status,
      currentReason: reason,
      updatedAt: now(),
    };
    this.storage.saveSession(session.info);
    this.bus.emit("session.status_changed", session.info);
    return session.info;
  }

  kill(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.info.status === "exited") return false;
    if (session.ptyProcess) {
      session.ptyProcess.kill();
    } else if (session.remote) {
      session.remote.send({ type: "kill", sessionId });
    } else {
      return false;
    }
    return true;
  }

  private handleOutput(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    const plainText = session.buffer.write(data);
    const timestamp = now();
    session.info = {
      ...session.info,
      lastOutputAt: timestamp,
      lastActivityAt: timestamp,
      updatedAt: timestamp,
      status: session.info.status === "starting" ? "running" : session.info.status,
    };

    const snapshot: ScreenSnapshot = {
      sessionId,
      cols: session.info.cols,
      rows: session.info.rows,
      text: session.buffer.snapshot(session.info.rows),
      cursorX: 0,
      cursorY: 0,
      updatedAt: timestamp,
    };

    this.storage.saveSession(session.info);
    this.storage.insertEvent({
      sessionId,
      type: "pty.output",
      source: "pty",
      rawText: data,
      plainText,
    });
    this.storage.upsertSnapshot(snapshot);
    this.bus.emit("pty.output", {
      session: session.info,
      rawText: data,
      plainText,
      snapshot,
    });
  }

  private recordInput(session: ManagedSession, data: string, source: EventSource): void {
    const timestamp = now();
    session.info = {
      ...session.info,
      status: session.info.status === "waiting_user" ? "running" : session.info.status,
      updatedAt: timestamp,
      lastActivityAt: timestamp,
      lastInputAt: timestamp,
      lastInputSource: source,
      currentReason: undefined,
      userActivity: session.info.userActivity
        ? {
            ...session.info.userActivity,
            status: "active",
            terminalIdleMs: 0,
            inactiveSince: undefined,
            updatedAt: timestamp,
            reason: undefined,
          }
        : undefined,
    };
    this.storage.saveSession(session.info);
    this.storage.insertEvent({
      sessionId: session.info.id,
      type: "pty.input",
      source,
      rawText: data,
      plainText: stripAnsi(data),
    });
    const resolved = this.storage.resolveOpenAlerts(session.info.id, source);
    for (const alert of resolved) {
      this.bus.emit("alert.resolved", alert);
    }
    this.bus.emit("pty.input", { session: session.info, text: data, source });
    this.bus.emit("session.status_changed", session.info);
  }

  private markExited(sessionId: string, exitCode: number): void {
    const exitedAt = now();
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const exitedSession: SessionInfo = {
      ...session.info,
      status: "exited",
      exitCode,
      exitedAt,
      updatedAt: exitedAt,
      lastActivityAt: exitedAt,
    };
    this.sessions.delete(sessionId);
    this.storage.deleteSession(sessionId);
    this.bus.emit("session.exited", exitedSession);
    this.bus.emit("session.deleted", { sessionId });
  }
}

export function defaultSessionName(cwd: string): string {
  return `${path.basename(cwd) || "session"}@${os.hostname().split(".")[0]}`;
}

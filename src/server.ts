import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { dashboardUrl } from "./config";
import { EventBus } from "./eventBus";
import { SessionManager } from "./sessionManager";
import { Storage } from "./storage";
import type {
  AgentDeskConfig,
  Alert,
  EventSource,
  OutputEventPayload,
  SessionInfo,
  UserActivityState,
} from "./types";
import { id, jsonBody } from "./util";

interface ApiContext {
  config: AgentDeskConfig;
  storage: Storage;
  sessions: SessionManager;
  bus: EventBus;
}

const PROJECT_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");

export class AgentDeskServer {
  private readonly server: http.Server;
  private readonly wss: WebSocketServer;

  constructor(private readonly ctx: ApiContext) {
    this.server = http.createServer((req, res) => void this.handleHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url || "/", this.ctx.config.publicBaseUrl);
      const isSessionSocket = url.pathname.startsWith("/ws/sessions/");
      const isAgentSocket = url.pathname === "/ws/agents";
      if ((!isSessionSocket && !isAgentSocket) || !this.isAuthenticated(req, url)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        if (isAgentSocket) {
          this.handleAgentSocket(ws, url);
        } else {
          this.handleSessionSocket(ws, url);
        }
      });
    });
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const onError = (error: Error) => {
        this.server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        this.server.off("error", onError);
        resolve();
      };
      this.server.once("error", onError);
      this.server.once("listening", onListening);
      this.server.listen(this.ctx.config.port, this.ctx.config.host);
    });
  }

  stop(): Promise<void> {
    for (const client of this.wss.clients) client.close();
    this.wss.close();
    return new Promise((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", this.ctx.config.publicBaseUrl);
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        this.sendJson(res, 200, { ok: true, status: "ok" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/") {
        this.redirect(res, dashboardUrl(this.ctx.config));
        return;
      }

      if (
        req.method === "GET" &&
        (url.pathname === "/dashboard" || /^\/sessions\/[^/]+$/.test(url.pathname))
      ) {
        if (!this.isAuthenticated(req, url)) {
          this.sendText(res, 403, "Forbidden");
          return;
        }
        this.setAuthCookie(res);
        this.serveFile(res, path.join(PUBLIC_DIR, "index.html"), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && url.pathname === "/app.js") {
        this.serveFile(res, path.join(PUBLIC_DIR, "app.js"), "application/javascript; charset=utf-8");
        return;
      }

      if (req.method === "GET" && url.pathname === "/styles.css") {
        this.serveFile(res, path.join(PUBLIC_DIR, "styles.css"), "text/css; charset=utf-8");
        return;
      }

      if (req.method === "GET" && url.pathname === "/vendor/xterm.css") {
        this.serveFile(
          res,
          path.join(PROJECT_ROOT, "node_modules/@xterm/xterm/css/xterm.css"),
          "text/css; charset=utf-8",
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/vendor/xterm.js") {
        this.serveFile(
          res,
          path.join(PROJECT_ROOT, "node_modules/@xterm/xterm/lib/xterm.js"),
          "application/javascript; charset=utf-8",
        );
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        if (!this.isAuthenticated(req, url)) {
          this.sendJson(res, 403, { error: "forbidden" });
          return;
        }
        await this.handleApi(req, res, url);
        return;
      }

      this.sendText(res, 404, "Not Found");
    } catch (error) {
      this.sendJson(res, 500, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    if (req.method === "GET" && url.pathname === "/api/status") {
      this.sendJson(res, 200, this.statusPayload());
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/settings") {
      this.sendJson(res, 200, {
        notificationsEnabled: this.ctx.config.notificationsEnabled,
        wecomWebhookUrl: this.ctx.config.wecomWebhookUrl,
        publicBaseUrl: this.ctx.config.publicBaseUrl,
        cooldownSeconds: this.ctx.config.notificationCooldownSeconds,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/settings") {
      const body = jsonBody<{
        notificationsEnabled?: boolean;
        wecomWebhookUrl?: string;
        publicBaseUrl?: string;
      }>(await this.readBody(req), {});

      if (typeof body.notificationsEnabled === "boolean") {
        this.ctx.config.notificationsEnabled = body.notificationsEnabled;
        this.ctx.storage.setSetting("notifications.enabled", String(body.notificationsEnabled));
      }
      if (typeof body.wecomWebhookUrl === "string") {
        this.ctx.config.wecomWebhookUrl = body.wecomWebhookUrl.trim();
        this.ctx.storage.setSetting("wecom.webhook_url", this.ctx.config.wecomWebhookUrl);
      }
      if (typeof body.publicBaseUrl === "string" && body.publicBaseUrl.trim()) {
        this.ctx.config.publicBaseUrl = body.publicBaseUrl.trim().replace(/\/+$/, "");
        this.ctx.storage.setSetting("server.public_base_url", this.ctx.config.publicBaseUrl);
      }

      this.sendJson(res, 200, {
        ok: true,
        notificationsEnabled: this.ctx.config.notificationsEnabled,
        wecomWebhookUrl: this.ctx.config.wecomWebhookUrl,
        publicBaseUrl: this.ctx.config.publicBaseUrl,
      });
      return;
    }

    const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (req.method === "GET" && sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]);
      const session = this.ctx.sessions.getSession(sessionId);
      if (!session) {
        this.sendJson(res, 404, { error: "session not found" });
        return;
      }
      this.sendJson(res, 200, {
        session,
        snapshot: this.ctx.sessions.getSnapshot(sessionId),
        alerts: this.ctx.storage.listAlerts(100).filter((alert) => alert.sessionId === sessionId),
      });
      return;
    }

    const inputMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/input$/);
    if (req.method === "POST" && inputMatch) {
      const body = jsonBody<{ data?: string; text?: string }>(await this.readBody(req), {});
      const data = body.data ?? body.text ?? "";
      const ok = this.ctx.sessions.write(
        decodeURIComponent(inputMatch[1]),
        this.normalizeDashboardInput(data),
        "dashboard",
      );
      this.sendJson(res, ok ? 200 : 404, { ok });
      return;
    }

    const muteMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/mute$/);
    if (req.method === "POST" && muteMatch) {
      const body = jsonBody<{ muted?: boolean }>(await this.readBody(req), {});
      const session = this.ctx.sessions.setMute(decodeURIComponent(muteMatch[1]), Boolean(body.muted));
      this.sendJson(res, session ? 200 : 404, { ok: Boolean(session), session });
      return;
    }

    const killMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/kill$/);
    if (req.method === "POST" && killMatch) {
      const ok = this.ctx.sessions.kill(decodeURIComponent(killMatch[1]));
      this.sendJson(res, ok ? 200 : 404, { ok });
      return;
    }

    this.sendJson(res, 404, { error: "not found" });
  }

  private handleSessionSocket(ws: WebSocket, url: URL): void {
    const sessionId = decodeURIComponent(url.pathname.replace("/ws/sessions/", ""));
    const session = this.ctx.sessions.getSession(sessionId);
    if (!session) {
      ws.close(1008, "session not found");
      return;
    }

    const send = (payload: unknown) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
    };

    send({
      type: "hello",
      session,
      snapshot: this.ctx.sessions.getSnapshot(sessionId),
      historyText: this.getSessionHistoryText(sessionId),
    });

    const onOutput = (payload: OutputEventPayload) => {
      if (payload.session.id === sessionId) {
        send({ type: "output", data: payload.rawText, snapshot: payload.snapshot });
      }
    };
    const onStatus = (updated: SessionInfo) => {
      if (updated.id === sessionId) send({ type: "status", session: updated });
    };
    const onDeleted = ({ sessionId: deletedSessionId }: { sessionId: string }) => {
      send({ type: "deleted", sessionId: deletedSessionId });
    };
    const onAlert = (alert: Alert) => {
      if (alert.sessionId === sessionId) send({ type: "alert", alert });
    };

    this.ctx.bus.on("pty.output", onOutput);
    this.ctx.bus.on("session.status_changed", onStatus);
    this.ctx.bus.on("session.deleted", onDeleted);
    this.ctx.bus.on("alert.created", onAlert);

    ws.on("message", (raw) => {
      const message = jsonBody<{ type?: string; data?: string; cols?: number; rows?: number }>(
        raw.toString(),
        {},
      );
      if (message.type === "input" && typeof message.data === "string") {
        this.ctx.sessions.write(sessionId, this.normalizeDashboardInput(message.data), "dashboard");
      }
    });

    ws.on("close", () => {
      this.ctx.bus.off("pty.output", onOutput);
      this.ctx.bus.off("session.status_changed", onStatus);
      this.ctx.bus.off("session.deleted", onDeleted);
      this.ctx.bus.off("alert.created", onAlert);
    });
  }

  private handleAgentSocket(ws: WebSocket, _url: URL): void {
    const agentId = id("agt");
    const send = (payload: unknown): boolean => {
      if (ws.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(payload));
      return true;
    };

    send({ type: "hello", agentId, serverTime: Date.now() });

    ws.on("message", (raw) => {
      const message = jsonBody<{
        type?: string;
        session?: SessionInfo;
        sessionId?: string;
        data?: string;
        source?: EventSource;
        cols?: number;
        rows?: number;
        exitCode?: number;
        activity?: UserActivityState;
      }>(raw.toString(), {});

      if (message.type === "register" && message.session) {
        const session = this.ctx.sessions.registerRemoteSession(message.session, {
          id: agentId,
          send,
        });
        send({ type: "registered", session });
        return;
      }

      if (!message.sessionId) return;

      if (message.type === "output" && typeof message.data === "string") {
        this.ctx.sessions.handleRemoteOutput(
          message.sessionId,
          message.data,
          message.cols,
          message.rows,
        );
      } else if (message.type === "input" && typeof message.data === "string") {
        this.ctx.sessions.handleRemoteInput(
          message.sessionId,
          message.data,
          this.eventSource(message.source),
        );
      } else if (
        message.type === "resize" &&
        typeof message.cols === "number" &&
        typeof message.rows === "number"
      ) {
        this.ctx.sessions.handleRemoteResize(message.sessionId, message.cols, message.rows);
      } else if (message.type === "user_activity" && message.activity) {
        const activity = this.userActivity(message.activity);
        if (activity) this.ctx.sessions.updateUserActivity(message.sessionId, activity);
      } else if (message.type === "exit") {
        this.ctx.sessions.handleRemoteExit(message.sessionId, message.exitCode ?? 0);
      }
    });

    ws.on("close", () => {
      this.ctx.sessions.detachRemote(agentId);
    });
  }

  private statusPayload(): unknown {
    const sessions = this.ctx.sessions.listSessions().map((session) => ({
      ...session,
      snapshot: this.ctx.sessions.getSnapshot(session.id),
      dashboardUrl: dashboardUrl(this.ctx.config, session.id),
    }));
    return {
      sessions,
      alerts: this.ctx.storage.listAlerts(100),
      settings: {
        notificationsEnabled: this.ctx.config.notificationsEnabled,
        wecomConfigured: Boolean(this.ctx.config.wecomWebhookUrl),
        publicBaseUrl: this.ctx.config.publicBaseUrl,
      },
      serverTime: Date.now(),
    };
  }

  private getSessionHistoryText(sessionId: string): string {
    const maxBytes = 512 * 1024;
    const events = this.ctx.storage.listRecentEvents(sessionId, "pty.output", 1000);
    let text = "";
    for (const event of events) {
      text += event.rawText;
      if (text.length > maxBytes) {
        text = text.slice(-maxBytes);
      }
    }
    return text;
  }

  private isAuthenticated(req: http.IncomingMessage, url: URL): boolean {
    const token = url.searchParams.get("token");
    if (token === this.ctx.config.authToken) return true;

    const auth = req.headers.authorization || "";
    if (auth === `Bearer ${this.ctx.config.authToken}`) return true;

    const cookie = req.headers.cookie || "";
    return cookie.split(";").some((part) => part.trim() === `agentdesk_token=${this.ctx.config.authToken}`);
  }

  private eventSource(source: EventSource | undefined): EventSource {
    if (source === "dashboard" || source === "local_terminal" || source === "system") {
      return source;
    }
    return "local_terminal";
  }

  private userActivity(activity: UserActivityState): UserActivityState | undefined {
    if (
      activity.status !== "active" &&
      activity.status !== "inactive" &&
      activity.status !== "unknown"
    ) {
      return undefined;
    }
    if (!Number.isFinite(activity.terminalIdleMs) || !Number.isFinite(activity.thresholdMs)) {
      return undefined;
    }
    const updatedAt = Number.isFinite(activity.updatedAt) ? activity.updatedAt : Date.now();
    return {
      status: activity.status,
      terminalIdleMs: Math.max(0, Math.floor(activity.terminalIdleMs)),
      systemIdleMs:
        activity.systemIdleMs === undefined
          ? undefined
          : Math.max(0, Math.floor(activity.systemIdleMs)),
      thresholdMs: Math.max(1, Math.floor(activity.thresholdMs)),
      inactiveSince:
        activity.inactiveSince === undefined
          ? undefined
          : Math.max(0, Math.floor(activity.inactiveSince)),
      updatedAt,
      reason: activity.reason ? String(activity.reason).slice(0, 200) : undefined,
    };
  }

  private normalizeDashboardInput(input: string): string {
    return input.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
  }

  private setAuthCookie(res: http.ServerResponse): void {
    res.setHeader("Set-Cookie", [
      `agentdesk_token=${this.ctx.config.authToken}; Path=/; HttpOnly; SameSite=Lax`,
    ]);
  }

  private redirect(res: http.ServerResponse, location: string): void {
    res.statusCode = 302;
    res.setHeader("Location", location);
    res.end();
  }

  private serveFile(res: http.ServerResponse, filePath: string, contentType: string): void {
    if (!fs.existsSync(filePath)) {
      this.sendText(res, 404, "Not Found");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    fs.createReadStream(filePath).pipe(res);
  }

  private sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(payload));
  }

  private sendText(res: http.ServerResponse, status: number, text: string): void {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(text);
  }

  private readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > 1024 * 1024) {
          req.destroy();
          reject(new Error("request body too large"));
        }
      });
      req.on("end", () => resolve(body));
      req.on("error", reject);
    });
  }
}

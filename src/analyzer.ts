import { EventBus } from "./eventBus";
import { WeComNotifier } from "./notifier";
import { SessionManager } from "./sessionManager";
import { Storage } from "./storage";
import type { AgentDeskConfig, OutputEventPayload, SessionInfo } from "./types";
import { now, truncate } from "./util";

interface AnalyzerRule {
  id: string;
  reason: string;
  pattern: RegExp;
  level: "needs_user" | "info";
  notify: boolean;
}

const RULES: AnalyzerRule[] = [
  {
    id: "confirm-english",
    reason: "检测到英文确认提示",
    pattern:
      /\b(do you want to continue|are you sure|proceed\?|continue\?\s*(\[[^\]]+\])?|press enter to continue|confirm\b|approval required|requires approval|permission required|allow this command|approve this command)\b/i,
    level: "needs_user",
    notify: true,
  },
  {
    id: "confirm-chinese",
    reason: "检测到中文确认提示",
    pattern: /(是否继续|是否确认|需要确认|请确认|按回车继续|允许执行|请求权限|权限审批|批准执行)/,
    level: "needs_user",
    notify: true,
  },
  {
    id: "agent-waiting",
    reason: "检测到 Agent 等待用户输入",
    pattern: /(waiting for your input|needs your input|input required|请回复|请输入|等待输入)/i,
    level: "needs_user",
    notify: true,
  },
];

export class Analyzer {
  private readonly lastNotificationByKey = new Map<string, number>();
  private idleTimer?: NodeJS.Timeout;

  constructor(
    private readonly config: AgentDeskConfig,
    private readonly storage: Storage,
    private readonly sessions: SessionManager,
    private readonly bus: EventBus,
    private readonly notifier: WeComNotifier,
  ) {}

  start(): void {
    this.bus.on("pty.output", (payload) => this.inspectOutput(payload));
    this.bus.on("pty.input", ({ session }) => {
      this.lastNotificationByKey.delete(`${session.id}:idle-waiting`);
    });
    this.idleTimer = setInterval(() => this.inspectIdleSessions(), 15_000);
    this.idleTimer.unref();
  }

  stop(): void {
    if (this.idleTimer) clearInterval(this.idleTimer);
  }

  private inspectOutput(payload: OutputEventPayload): void {
    const text = `${payload.plainText}\n${payload.snapshot.text}`;
    for (const rule of RULES) {
      if (rule.pattern.test(text)) {
        this.openAlert(payload.session, rule, truncate(payload.snapshot.text.trim(), 500));
        return;
      }
    }
  }

  private inspectIdleSessions(): void {
    const timestamp = now();
    for (const session of this.sessions.listSessions()) {
      if (session.status !== "running") continue;
      if (!session.lastOutputAt || !session.lastInputAt) continue;
      const idleMs = timestamp - Math.max(session.lastOutputAt, session.lastInputAt);
      if (idleMs < this.config.analyzerIdleSeconds * 1000) continue;
      const snapshot = this.sessions.getSnapshot(session.id);
      const text = snapshot?.text || "";
      if (!/[?>:] ?$|\?$|continue|input|请输入|确认|继续/i.test(text.trim())) continue;
      this.openAlert(
        session,
        {
          id: "idle-waiting",
          reason: "长时间无输出，可能等待用户输入",
          pattern: /.*/,
          level: "info",
          notify: false,
        },
        truncate(text.trim(), 500),
      );
    }
  }

  private openAlert(session: SessionInfo, rule: AnalyzerRule, summary: string): void {
    if (this.storage.hasOpenAlert(session.id, rule.id)) {
      return;
    }

    const updated = this.sessions.setStatus(session.id, "waiting_user", rule.reason) || session;
    const alert = this.storage.createAlert({
      sessionId: session.id,
      ruleId: rule.id,
      level: rule.level,
      reason: rule.reason,
      summary,
    });
    this.bus.emit("alert.created", alert);

    if (!rule.notify || updated.muteNotifications) return;

    const key = `${session.id}:${rule.id}`;
    const lastSent = this.lastNotificationByKey.get(key) || 0;
    if (now() - lastSent < this.config.notificationCooldownSeconds * 1000) {
      return;
    }
    this.lastNotificationByKey.set(key, now());
    void this.notifier.sendAlert(alert, updated);
  }
}


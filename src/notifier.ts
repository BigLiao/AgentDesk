import { dashboardUrl } from "./config";
import { Storage } from "./storage";
import type { AgentDeskConfig, Alert, SessionInfo } from "./types";
import { now, truncate } from "./util";

export class WeComNotifier {
  constructor(
    private readonly config: AgentDeskConfig,
    private readonly storage: Storage,
  ) {}

  async sendAlert(alert: Alert, session: SessionInfo): Promise<void> {
    const record = this.storage.createNotification({
      alertId: alert.id,
      sessionId: session.id,
      channel: "wecom_robot",
      target: this.config.wecomWebhookUrl || "(not configured)",
      status:
        !this.config.notificationsEnabled || !this.config.wecomWebhookUrl ? "skipped" : "pending",
    });

    if (!this.config.notificationsEnabled || !this.config.wecomWebhookUrl) {
      this.storage.updateNotification(record.id, {
        status: "skipped",
        errorMessage: "notifications disabled or WECOM webhook not configured",
      });
      return;
    }

    const link = dashboardUrl(this.config, session.id);
    const content = [
      "**[AgentDesk] 需要用户处理**",
      "",
      `> 会话：${session.name}`,
      `> 状态：${session.status}`,
      `> 原因：${truncate(alert.reason, 120)}`,
      `> 时间：${new Date(alert.createdAt).toLocaleString()}`,
      "",
      `[打开 Dashboard](${link})`,
    ].join("\n");

    try {
      const response = await fetch(this.config.wecomWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { content },
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { errcode?: number; errmsg?: string };
      if (!response.ok || (body.errcode != null && body.errcode !== 0)) {
        const message = body.errmsg || `HTTP ${response.status}`;
        this.storage.updateNotification(record.id, {
          status: "failed",
          errorMessage: message,
          sentAt: now(),
        });
        return;
      }
      this.storage.updateNotification(record.id, { status: "sent", sentAt: now() });
    } catch (error) {
      this.storage.updateNotification(record.id, {
        status: "failed",
        errorMessage: error instanceof Error ? error.message : String(error),
        sentAt: now(),
      });
    }
  }
}


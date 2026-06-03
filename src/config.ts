import path from "node:path";
import { coercePort, parseBoolean, token } from "./util";
import type { AgentDeskConfig } from "./types";

export interface ConfigOverrides {
  host?: string;
  port?: number;
  publicBaseUrl?: string;
  authToken?: string;
  dataDir?: string;
  defaultShell?: string;
  wecomWebhookUrl?: string;
  notificationsEnabled?: boolean;
}

export function loadConfig(overrides: ConfigOverrides = {}): AgentDeskConfig {
  const host = overrides.host || process.env.AGENTDESK_HOST || "127.0.0.1";
  const port = coercePort(overrides.port || process.env.AGENTDESK_PORT, 17321);
  const publicBaseUrl =
    overrides.publicBaseUrl ||
    process.env.AGENTDESK_PUBLIC_BASE_URL ||
    `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
  const dataDir =
    overrides.dataDir ||
    process.env.AGENTDESK_DATA_DIR ||
    path.join(process.cwd(), ".agentdesk");
  const wecomWebhookUrl =
    overrides.wecomWebhookUrl ||
    process.env.AGENTDESK_WECOM_WEBHOOK_URL ||
    process.env.WECOM_WEBHOOK_URL ||
    "";
  const notificationsEnabled =
    overrides.notificationsEnabled ??
    parseBoolean(process.env.AGENTDESK_NOTIFICATIONS_ENABLED, Boolean(wecomWebhookUrl));

  return {
    host,
    port,
    publicBaseUrl: publicBaseUrl.replace(/\/+$/, ""),
    authToken: overrides.authToken || process.env.AGENTDESK_TOKEN || token(),
    dataDir,
    dbPath: path.join(dataDir, "agentdesk.sqlite"),
    defaultShell: overrides.defaultShell || process.env.SHELL || "/bin/zsh",
    notificationsEnabled,
    notificationCooldownSeconds: coercePort(
      process.env.AGENTDESK_NOTIFICATION_COOLDOWN_SECONDS,
      300,
    ),
    wecomWebhookUrl,
    analyzerIdleSeconds: coercePort(process.env.AGENTDESK_ANALYZER_IDLE_SECONDS, 180),
  };
}

export function dashboardUrl(config: AgentDeskConfig, sessionId?: string): string {
  const pathPart = sessionId ? `/sessions/${encodeURIComponent(sessionId)}` : "/dashboard";
  return `${config.publicBaseUrl}${pathPart}?token=${encodeURIComponent(config.authToken)}`;
}

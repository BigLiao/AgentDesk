export type SessionStatus = "starting" | "running" | "waiting_user" | "exited" | "error";
export type UserActivityStatus = "active" | "inactive" | "unknown";

export interface UserActivityState {
  status: UserActivityStatus;
  terminalIdleMs: number;
  systemIdleMs?: number;
  thresholdMs: number;
  inactiveSince?: number;
  updatedAt: number;
  reason?: string;
}

export type EventType =
  | "pty.input"
  | "pty.output"
  | "pty.resize"
  | "session.created"
  | "session.exited"
  | "session.status_changed"
  | "alert.created"
  | "alert.resolved";

export type EventSource = "local_terminal" | "dashboard" | "system" | "pty";

export interface AgentDeskConfig {
  host: string;
  port: number;
  publicBaseUrl: string;
  authToken: string;
  dataDir: string;
  dbPath: string;
  defaultShell: string;
  notificationsEnabled: boolean;
  notificationCooldownSeconds: number;
  wecomWebhookUrl: string;
  analyzerIdleSeconds: number;
}

export interface SessionInfo {
  id: string;
  name: string;
  cwd: string;
  shell: string;
  command: string;
  origin?: "local" | "remote";
  agentId?: string;
  nodeName?: string;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  exitedAt?: number;
  exitCode?: number | null;
  lastActivityAt: number;
  lastInputAt?: number;
  lastOutputAt?: number;
  muteNotifications: boolean;
  cols: number;
  rows: number;
  lastInputSource?: EventSource;
  currentReason?: string;
  userActivity?: UserActivityState;
}

export interface PtyEvent {
  id: string;
  sessionId: string;
  type: EventType;
  source: EventSource;
  rawText: string;
  plainText: string;
  createdAt: number;
}

export interface ScreenSnapshot {
  sessionId: string;
  cols: number;
  rows: number;
  text: string;
  cursorX: number;
  cursorY: number;
  updatedAt: number;
}

export interface Alert {
  id: string;
  sessionId: string;
  ruleId: string;
  level: "info" | "needs_user" | "error";
  status: "open" | "resolved" | "ignored";
  reason: string;
  summary: string;
  createdAt: number;
  resolvedAt?: number;
  resolvedBy?: EventSource | "system";
}

export interface NotificationRecord {
  id: string;
  alertId: string;
  sessionId: string;
  channel: "wecom_robot";
  target: string;
  status: "pending" | "sent" | "failed" | "skipped";
  errorMessage?: string;
  createdAt: number;
  sentAt?: number;
}

export interface OutputEventPayload {
  session: SessionInfo;
  rawText: string;
  plainText: string;
  snapshot: ScreenSnapshot;
}

export interface InputEventPayload {
  session: SessionInfo;
  text: string;
  source: EventSource;
}

export interface SessionDeletedPayload {
  sessionId: string;
}

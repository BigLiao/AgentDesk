import fs from "node:fs";
import path from "node:path";
import type {
  Alert,
  EventSource,
  EventType,
  NotificationRecord,
  PtyEvent,
  ScreenSnapshot,
  SessionInfo,
  SessionStatus,
  UserActivityStatus,
} from "./types";
import { id, now } from "./util";

const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: any };

function boolInt(value: boolean): number {
  return value ? 1 : 0;
}

function readBool(value: unknown): boolean {
  return value === 1 || value === true;
}

export class Storage {
  private readonly db: any;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.migrate();
    this.deleteExitedSessions();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cwd TEXT NOT NULL,
        shell TEXT NOT NULL,
        command TEXT NOT NULL,
        origin TEXT,
        agent_id TEXT,
        node_name TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        exited_at INTEGER,
        exit_code INTEGER,
        last_activity_at INTEGER NOT NULL,
        last_input_at INTEGER,
        last_output_at INTEGER,
        mute_notifications INTEGER NOT NULL DEFAULT 0,
        cols INTEGER NOT NULL DEFAULT 80,
        rows INTEGER NOT NULL DEFAULT 24,
        last_input_source TEXT,
        current_reason TEXT,
        user_activity_status TEXT,
        user_activity_terminal_idle_ms INTEGER,
        user_activity_system_idle_ms INTEGER,
        user_activity_threshold_ms INTEGER,
        user_activity_inactive_since INTEGER,
        user_activity_updated_at INTEGER,
        user_activity_reason TEXT
      );

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        source TEXT NOT NULL,
        raw_text TEXT NOT NULL,
        plain_text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_session_created
        ON events(session_id, created_at);

      CREATE TABLE IF NOT EXISTS screen_snapshots (
        session_id TEXT PRIMARY KEY,
        cols INTEGER NOT NULL,
        rows INTEGER NOT NULL,
        text TEXT NOT NULL,
        cursor_x INTEGER NOT NULL DEFAULT 0,
        cursor_y INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        level TEXT NOT NULL,
        status TEXT NOT NULL,
        reason TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER,
        resolved_by TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_alerts_session_status
        ON alerts(session_id, status, created_at);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        alert_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        target TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        sent_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    for (const column of [
      "ALTER TABLE sessions ADD COLUMN origin TEXT",
      "ALTER TABLE sessions ADD COLUMN agent_id TEXT",
      "ALTER TABLE sessions ADD COLUMN node_name TEXT",
      "ALTER TABLE sessions ADD COLUMN user_activity_status TEXT",
      "ALTER TABLE sessions ADD COLUMN user_activity_terminal_idle_ms INTEGER",
      "ALTER TABLE sessions ADD COLUMN user_activity_system_idle_ms INTEGER",
      "ALTER TABLE sessions ADD COLUMN user_activity_threshold_ms INTEGER",
      "ALTER TABLE sessions ADD COLUMN user_activity_inactive_since INTEGER",
      "ALTER TABLE sessions ADD COLUMN user_activity_updated_at INTEGER",
      "ALTER TABLE sessions ADD COLUMN user_activity_reason TEXT",
    ]) {
      try {
        this.db.exec(column);
      } catch {
        // Column already exists on upgraded databases.
      }
    }
  }

  saveSession(session: SessionInfo): void {
    this.db
      .prepare(`
        INSERT INTO sessions (
          id, name, cwd, shell, command, origin, agent_id, node_name, status, created_at, updated_at, exited_at, exit_code,
          last_activity_at, last_input_at, last_output_at, mute_notifications, cols, rows,
          last_input_source, current_reason, user_activity_status, user_activity_terminal_idle_ms,
          user_activity_system_idle_ms, user_activity_threshold_ms, user_activity_inactive_since,
          user_activity_updated_at, user_activity_reason
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          cwd = excluded.cwd,
          shell = excluded.shell,
          command = excluded.command,
          origin = excluded.origin,
          agent_id = excluded.agent_id,
          node_name = excluded.node_name,
          status = excluded.status,
          updated_at = excluded.updated_at,
          exited_at = excluded.exited_at,
          exit_code = excluded.exit_code,
          last_activity_at = excluded.last_activity_at,
          last_input_at = excluded.last_input_at,
          last_output_at = excluded.last_output_at,
          mute_notifications = excluded.mute_notifications,
          cols = excluded.cols,
          rows = excluded.rows,
          last_input_source = excluded.last_input_source,
          current_reason = excluded.current_reason,
          user_activity_status = excluded.user_activity_status,
          user_activity_terminal_idle_ms = excluded.user_activity_terminal_idle_ms,
          user_activity_system_idle_ms = excluded.user_activity_system_idle_ms,
          user_activity_threshold_ms = excluded.user_activity_threshold_ms,
          user_activity_inactive_since = excluded.user_activity_inactive_since,
          user_activity_updated_at = excluded.user_activity_updated_at,
          user_activity_reason = excluded.user_activity_reason
      `)
      .run(
        session.id,
        session.name,
        session.cwd,
        session.shell,
        session.command,
        session.origin ?? null,
        session.agentId ?? null,
        session.nodeName ?? null,
        session.status,
        session.createdAt,
        session.updatedAt,
        session.exitedAt ?? null,
        session.exitCode ?? null,
        session.lastActivityAt,
        session.lastInputAt ?? null,
        session.lastOutputAt ?? null,
        boolInt(session.muteNotifications),
        session.cols,
        session.rows,
        session.lastInputSource ?? null,
        session.currentReason ?? null,
        session.userActivity?.status ?? null,
        session.userActivity?.terminalIdleMs ?? null,
        session.userActivity?.systemIdleMs ?? null,
        session.userActivity?.thresholdMs ?? null,
        session.userActivity?.inactiveSince ?? null,
        session.userActivity?.updatedAt ?? null,
        session.userActivity?.reason ?? null,
      );
  }

  updateSession(
    sessionId: string,
    patch: Partial<
      Pick<
        SessionInfo,
        | "status"
        | "updatedAt"
        | "exitedAt"
        | "exitCode"
        | "lastActivityAt"
        | "lastInputAt"
        | "lastOutputAt"
        | "muteNotifications"
        | "cols"
        | "rows"
        | "lastInputSource"
        | "currentReason"
        | "userActivity"
      >
    >,
  ): void {
    const row = this.getSession(sessionId);
    if (!row) return;
    this.saveSession({ ...row, ...patch, updatedAt: patch.updatedAt ?? now() });
  }

  getSession(sessionId: string): SessionInfo | undefined {
    const row = this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(sessionId);
    return row ? this.mapSession(row) : undefined;
  }

  listSessions(): SessionInfo[] {
    return this.db
      .prepare("SELECT * FROM sessions ORDER BY created_at ASC")
      .all()
      .map((row: unknown) => this.mapSession(row as Record<string, unknown>));
  }

  deleteSession(sessionId: string): void {
    this.db.prepare("DELETE FROM notifications WHERE session_id = ?").run(sessionId);
    this.db.prepare("DELETE FROM alerts WHERE session_id = ?").run(sessionId);
    this.db.prepare("DELETE FROM screen_snapshots WHERE session_id = ?").run(sessionId);
    this.db.prepare("DELETE FROM events WHERE session_id = ?").run(sessionId);
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
  }

  deleteExitedSessions(): number {
    const rows = this.db.prepare("SELECT id FROM sessions WHERE status = 'exited'").all();
    for (const row of rows) {
      this.deleteSession(String(row.id));
    }
    return rows.length;
  }

  insertEvent(input: {
    sessionId: string;
    type: EventType;
    source: EventSource;
    rawText: string;
    plainText: string;
  }): PtyEvent {
    const event: PtyEvent = {
      id: id("evt"),
      sessionId: input.sessionId,
      type: input.type,
      source: input.source,
      rawText: input.rawText,
      plainText: input.plainText,
      createdAt: now(),
    };
    this.db
      .prepare(`
        INSERT INTO events (id, session_id, type, source, raw_text, plain_text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        event.id,
        event.sessionId,
        event.type,
        event.source,
        event.rawText,
        event.plainText,
        event.createdAt,
      );
    return event;
  }

  listRecentEvents(sessionId: string, type: EventType, limit = 500): PtyEvent[] {
    const rows = this.db
      .prepare(`
        SELECT * FROM (
          SELECT * FROM events
          WHERE session_id = ? AND type = ?
          ORDER BY created_at DESC
          LIMIT ?
        )
        ORDER BY created_at ASC
      `)
      .all(sessionId, type, limit);
    return rows.map((row: unknown) => this.mapEvent(row as Record<string, unknown>));
  }

  upsertSnapshot(snapshot: ScreenSnapshot): void {
    this.db
      .prepare(`
        INSERT INTO screen_snapshots (session_id, cols, rows, text, cursor_x, cursor_y, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          cols = excluded.cols,
          rows = excluded.rows,
          text = excluded.text,
          cursor_x = excluded.cursor_x,
          cursor_y = excluded.cursor_y,
          updated_at = excluded.updated_at
      `)
      .run(
        snapshot.sessionId,
        snapshot.cols,
        snapshot.rows,
        snapshot.text,
        snapshot.cursorX,
        snapshot.cursorY,
        snapshot.updatedAt,
      );
  }

  getSnapshot(sessionId: string): ScreenSnapshot | undefined {
    const row = this.db
      .prepare("SELECT * FROM screen_snapshots WHERE session_id = ?")
      .get(sessionId);
    if (!row) return undefined;
    return {
      sessionId: row.session_id,
      cols: row.cols,
      rows: row.rows,
      text: row.text,
      cursorX: row.cursor_x,
      cursorY: row.cursor_y,
      updatedAt: row.updated_at,
    };
  }

  createAlert(input: {
    sessionId: string;
    ruleId: string;
    level: Alert["level"];
    reason: string;
    summary: string;
  }): Alert {
    const alert: Alert = {
      id: id("alt"),
      sessionId: input.sessionId,
      ruleId: input.ruleId,
      level: input.level,
      status: "open",
      reason: input.reason,
      summary: input.summary,
      createdAt: now(),
    };
    this.db
      .prepare(`
        INSERT INTO alerts (id, session_id, rule_id, level, status, reason, summary, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        alert.id,
        alert.sessionId,
        alert.ruleId,
        alert.level,
        alert.status,
        alert.reason,
        alert.summary,
        alert.createdAt,
      );
    return alert;
  }

  hasOpenAlert(sessionId: string, ruleId: string): boolean {
    const row = this.db
      .prepare("SELECT id FROM alerts WHERE session_id = ? AND rule_id = ? AND status = 'open' LIMIT 1")
      .get(sessionId, ruleId);
    return Boolean(row);
  }

  resolveOpenAlerts(sessionId: string, resolvedBy: EventSource | "system"): Alert[] {
    const rows = this.db
      .prepare("SELECT * FROM alerts WHERE session_id = ? AND status = 'open'")
      .all(sessionId);
    const resolvedAt = now();
    this.db
      .prepare(`
        UPDATE alerts SET status = 'resolved', resolved_at = ?, resolved_by = ?
        WHERE session_id = ? AND status = 'open'
      `)
      .run(resolvedAt, resolvedBy, sessionId);
    return rows.map((row: unknown) =>
      this.mapAlert({ ...(row as Record<string, unknown>), status: "resolved", resolved_at: resolvedAt, resolved_by: resolvedBy }),
    );
  }

  listAlerts(limit = 100): Alert[] {
    return this.db
      .prepare("SELECT * FROM alerts ORDER BY created_at DESC LIMIT ?")
      .all(limit)
      .map((row: unknown) => this.mapAlert(row as Record<string, unknown>));
  }

  createNotification(input: {
    alertId: string;
    sessionId: string;
    channel: NotificationRecord["channel"];
    target: string;
    status?: NotificationRecord["status"];
  }): NotificationRecord {
    const record: NotificationRecord = {
      id: id("ntf"),
      alertId: input.alertId,
      sessionId: input.sessionId,
      channel: input.channel,
      target: input.target,
      status: input.status || "pending",
      createdAt: now(),
    };
    this.db
      .prepare(`
        INSERT INTO notifications
          (id, alert_id, session_id, channel, target, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.alertId,
        record.sessionId,
        record.channel,
        record.target,
        record.status,
        record.createdAt,
      );
    return record;
  }

  updateNotification(idValue: string, patch: Partial<NotificationRecord>): void {
    this.db
      .prepare(`
        UPDATE notifications
        SET status = COALESCE(?, status),
            error_message = COALESCE(?, error_message),
            sent_at = COALESCE(?, sent_at)
        WHERE id = ?
      `)
      .run(patch.status ?? null, patch.errorMessage ?? null, patch.sentAt ?? null, idValue);
  }

  getSetting(key: string): string | undefined {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    return row ? String(row.value) : undefined;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `)
      .run(key, value, now());
  }

  listSettings(): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM settings").all();
    const settings: Record<string, string> = {};
    for (const row of rows) {
      settings[String(row.key)] = String(row.value);
    }
    return settings;
  }

  private mapSession(row: Record<string, unknown>): SessionInfo {
    return {
      id: String(row.id),
      name: String(row.name),
      cwd: String(row.cwd),
      shell: String(row.shell),
      command: String(row.command),
      origin: row.origin ? (String(row.origin) as SessionInfo["origin"]) : undefined,
      agentId: row.agent_id ? String(row.agent_id) : undefined,
      nodeName: row.node_name ? String(row.node_name) : undefined,
      status: String(row.status) as SessionStatus,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      exitedAt: row.exited_at == null ? undefined : Number(row.exited_at),
      exitCode: row.exit_code == null ? undefined : Number(row.exit_code),
      lastActivityAt: Number(row.last_activity_at),
      lastInputAt: row.last_input_at == null ? undefined : Number(row.last_input_at),
      lastOutputAt: row.last_output_at == null ? undefined : Number(row.last_output_at),
      muteNotifications: readBool(row.mute_notifications),
      cols: Number(row.cols),
      rows: Number(row.rows),
      lastInputSource: row.last_input_source ? (String(row.last_input_source) as EventSource) : undefined,
      currentReason: row.current_reason ? String(row.current_reason) : undefined,
      userActivity: row.user_activity_status
        ? {
            status: String(row.user_activity_status) as UserActivityStatus,
            terminalIdleMs: Number(row.user_activity_terminal_idle_ms ?? 0),
            systemIdleMs:
              row.user_activity_system_idle_ms == null
                ? undefined
                : Number(row.user_activity_system_idle_ms),
            thresholdMs: Number(row.user_activity_threshold_ms ?? 600_000),
            inactiveSince:
              row.user_activity_inactive_since == null
                ? undefined
                : Number(row.user_activity_inactive_since),
            updatedAt: Number(row.user_activity_updated_at ?? row.updated_at),
            reason: row.user_activity_reason ? String(row.user_activity_reason) : undefined,
          }
        : undefined,
    };
  }

  private mapEvent(row: Record<string, unknown>): PtyEvent {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      type: String(row.type) as EventType,
      source: String(row.source) as EventSource,
      rawText: String(row.raw_text),
      plainText: String(row.plain_text),
      createdAt: Number(row.created_at),
    };
  }

  private mapAlert(row: Record<string, unknown>): Alert {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      ruleId: String(row.rule_id),
      level: String(row.level) as Alert["level"],
      status: String(row.status) as Alert["status"],
      reason: String(row.reason),
      summary: String(row.summary),
      createdAt: Number(row.created_at),
      resolvedAt: row.resolved_at == null ? undefined : Number(row.resolved_at),
      resolvedBy: row.resolved_by ? (String(row.resolved_by) as Alert["resolvedBy"]) : undefined,
    };
  }
}

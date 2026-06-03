import { Analyzer } from "./analyzer";
import { loadConfig, type ConfigOverrides } from "./config";
import { EventBus } from "./eventBus";
import { WeComNotifier } from "./notifier";
import { AgentDeskServer } from "./server";
import { defaultSessionName, SessionManager, type CreateSessionOptions } from "./sessionManager";
import { Storage } from "./storage";
import type { AgentDeskConfig, SessionInfo } from "./types";

export class AgentDeskApp {
  readonly config: AgentDeskConfig;
  readonly storage: Storage;
  readonly bus: EventBus;
  readonly sessions: SessionManager;
  readonly notifier: WeComNotifier;
  readonly analyzer: Analyzer;
  readonly server: AgentDeskServer;

  constructor(overrides: ConfigOverrides = {}) {
    this.config = loadConfig(overrides);
    this.storage = new Storage(this.config.dbPath);
    this.applyPersistedSettings();
    this.bus = new EventBus();
    this.sessions = new SessionManager(this.storage, this.bus, this.config.defaultShell);
    this.notifier = new WeComNotifier(this.config, this.storage);
    this.analyzer = new Analyzer(
      this.config,
      this.storage,
      this.sessions,
      this.bus,
      this.notifier,
    );
    this.server = new AgentDeskServer({
      config: this.config,
      storage: this.storage,
      sessions: this.sessions,
      bus: this.bus,
    });
  }

  async start(): Promise<void> {
    this.analyzer.start();
    await this.server.start();
  }

  async stop(): Promise<void> {
    this.analyzer.stop();
    await this.server.stop().catch(() => undefined);
    this.storage.close();
  }

  createSession(options: CreateSessionOptions = {}): SessionInfo {
    const cwd = options.cwd || process.cwd();
    return this.sessions.createSession({
      ...options,
      name: options.name || defaultSessionName(cwd),
    });
  }

  private applyPersistedSettings(): void {
    const settings = this.storage.listSettings();
    if (settings["wecom.webhook_url"] != null) {
      this.config.wecomWebhookUrl = settings["wecom.webhook_url"];
    }
    if (settings["notifications.enabled"] != null) {
      this.config.notificationsEnabled = settings["notifications.enabled"] === "true";
    }
    if (settings["server.public_base_url"]) {
      this.config.publicBaseUrl = settings["server.public_base_url"].replace(/\/+$/, "");
    }
  }
}

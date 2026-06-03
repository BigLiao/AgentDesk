import { EventEmitter } from "node:events";
import type {
  Alert,
  EventType,
  InputEventPayload,
  OutputEventPayload,
  SessionDeletedPayload,
  SessionInfo,
} from "./types";

interface Events {
  "pty.output": OutputEventPayload;
  "pty.input": InputEventPayload;
  "session.created": SessionInfo;
  "session.exited": SessionInfo;
  "session.deleted": SessionDeletedPayload;
  "session.status_changed": SessionInfo;
  "alert.created": Alert;
  "alert.resolved": Alert;
}

export class EventBus {
  private readonly emitter = new EventEmitter();

  on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): void {
    this.emitter.on(event, listener as (payload: unknown) => void);
  }

  off<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): void {
    this.emitter.off(event, listener as (payload: unknown) => void);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    this.emitter.emit(event, payload);
  }

  emitTyped(event: EventType, payload: unknown): void {
    this.emitter.emit(event, payload);
  }
}

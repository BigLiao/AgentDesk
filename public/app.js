(function () {
  const params = new URLSearchParams(window.location.search);
  const incomingToken = params.get("token");
  if (incomingToken) localStorage.setItem("agentdesk_token", incomingToken);
  const token = incomingToken || localStorage.getItem("agentdesk_token") || "";

  const state = {
    sessions: [],
    alerts: [],
    activeId: sessionIdFromPath(),
    term: null,
    ws: null,
    zoom: Number.parseFloat(localStorage.getItem("agentdesk_terminal_zoom") || "1") || 1,
    baseFontSize: 13,
  };

  const els = {
    serverMeta: document.getElementById("server-meta"),
    dot: document.getElementById("connection-dot"),
    sessions: document.getElementById("session-list"),
    alerts: document.getElementById("alert-list"),
    terminal: document.getElementById("terminal"),
    sessionName: document.getElementById("session-name"),
    sessionDetail: document.getElementById("session-detail"),
    mute: document.getElementById("mute-button"),
    kill: document.getElementById("kill-button"),
    zoomOut: document.getElementById("zoom-out-button"),
    zoomIn: document.getElementById("zoom-in-button"),
    zoomReset: document.getElementById("zoom-reset-button"),
    zoomLabel: document.getElementById("zoom-label"),
    form: document.getElementById("send-form"),
    input: document.getElementById("send-input"),
    settingsForm: document.getElementById("settings-form"),
    publicUrl: document.getElementById("public-url-input"),
    wecom: document.getElementById("wecom-input"),
    notifications: document.getElementById("notifications-input"),
    settingsStatus: document.getElementById("settings-status"),
  };

  function sessionIdFromPath() {
    const match = window.location.pathname.match(/^\/sessions\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function api(path) {
    const joiner = path.includes("?") ? "&" : "?";
    return `${path}${joiner}token=${encodeURIComponent(token)}`;
  }

  async function fetchJson(path, options) {
    const resp = await fetch(api(path), {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options && options.headers ? options.headers : {}),
      },
    });
    if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
    return resp.json();
  }

  function esc(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shortTime(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleTimeString();
  }

  function duration(ms) {
    if (!Number.isFinite(ms)) return "";
    if (ms < 60_000) return `${Math.max(0, Math.round(ms / 1000))}s`;
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 60) return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  function activityStatus(session) {
    return session && session.userActivity ? session.userActivity.status : "unknown";
  }

  function activityLabel(session) {
    const activity = session && session.userActivity;
    if (!activity) return "activity unknown";
    if (activity.status === "inactive") return `user inactive ${duration(activity.terminalIdleMs)}`;
    if (activity.status === "active") return "user active";
    return "activity unknown";
  }

  function activityMeta(session) {
    const activity = session && session.userActivity;
    if (!activity) return "activity unknown";
    const terminalIdle = `terminal idle ${duration(activity.terminalIdleMs)}`;
    const systemIdle =
      activity.systemIdleMs === undefined ? "system idle unknown" : `system idle ${duration(activity.systemIdleMs)}`;
    return `${terminalIdle}, ${systemIdle}`;
  }

  function activityBadge(session) {
    const status = activityStatus(session);
    const label =
      status === "inactive" ? "user inactive" : status === "active" ? "user active" : "idle unknown";
    return `<span class="activity-badge ${esc(status)}">${esc(label)}</span>`;
  }

  async function refresh() {
    try {
      const data = await fetchJson("/api/status");
      state.sessions = data.sessions || [];
      state.alerts = data.alerts || [];
      if (!state.activeId && state.sessions.length) state.activeId = state.sessions[0].id;
      els.serverMeta.textContent = data.settings && data.settings.wecomConfigured ? "WeCom on" : "Local only";
      if (data.settings) {
        els.publicUrl.value = data.settings.publicBaseUrl || "";
        els.notifications.checked = Boolean(data.settings.notificationsEnabled);
      }
      els.dot.classList.add("connected");
      render();
      if (state.activeId && (!state.ws || state.ws.readyState > 1)) connect(state.activeId);
      syncTerminalSize(activeSession());
    } catch (error) {
      els.serverMeta.textContent = error.message;
      els.dot.classList.remove("connected");
    }
  }

  function render() {
    renderSessions();
    renderAlerts();
    renderActiveHeader();
  }

  function activeSession() {
    return state.sessions.find((session) => session.id === state.activeId);
  }

  function renderSessions() {
    if (!state.sessions.length) {
      els.sessions.innerHTML = '<div class="empty">No sessions</div>';
      return;
    }
    els.sessions.innerHTML = state.sessions
      .map((session) => {
        const active = session.id === state.activeId ? " active" : "";
        return `
          <div class="session-item${active}" data-session="${esc(session.id)}">
            <div class="session-title">
              <span>${esc(session.name)}</span>
              <span class="badge-row">
                <span class="badge ${esc(session.status)}">${esc(session.status)}</span>
                ${activityBadge(session)}
              </span>
            </div>
            <div class="session-meta">
              ${esc(session.cwd)}<br>
              ${session.currentReason ? esc(session.currentReason) + "<br>" : ""}
              ${esc(activityMeta(session))}<br>
              output ${esc(shortTime(session.lastOutputAt))}
            </div>
          </div>
        `;
      })
      .join("");

    els.sessions.querySelectorAll("[data-session]").forEach((node) => {
      node.addEventListener("click", () => {
        const id = node.getAttribute("data-session");
        if (id) selectSession(id);
      });
    });
  }

  function renderAlerts() {
    const open = state.alerts.filter((alert) => alert.status === "open").slice(0, 8);
    if (!open.length) {
      els.alerts.innerHTML = '<div class="empty">No open alerts</div>';
      return;
    }
    els.alerts.innerHTML = open
      .map(
        (alert) => `
          <div class="alert-item">
            <div class="session-title">
              <span>${esc(alert.reason)}</span>
              <span class="badge ${esc(alert.level)}">${esc(alert.level)}</span>
            </div>
            <div class="alert-meta">${esc(alert.summary || "")}</div>
          </div>
        `,
      )
      .join("");
  }

  function renderActiveHeader() {
    const session = activeSession();
    if (!session) {
      els.sessionName.textContent = "No Session";
      els.sessionDetail.textContent = "";
      els.mute.disabled = true;
      els.kill.disabled = true;
      return;
    }
    els.sessionName.textContent = session.name;
    els.sessionDetail.textContent = `${session.status} · ${activityLabel(session)} · ${session.cwd}`;
    els.mute.textContent = session.muteNotifications ? "Unmute" : "Mute";
    els.mute.disabled = false;
    els.kill.disabled = session.status === "exited";
    syncTerminalSize(session);
  }

  function selectSession(id) {
    state.activeId = id;
    window.history.replaceState(null, "", `/sessions/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`);
    render();
    connect(id);
  }

  function removeSession(id) {
    const wasActive = state.activeId === id;
    state.sessions = state.sessions.filter((session) => session.id !== id);
    state.alerts = state.alerts.filter((alert) => alert.sessionId !== id);
    if (wasActive) {
      state.activeId = state.sessions.length ? state.sessions[0].id : "";
      if (state.ws) {
        const ws = state.ws;
        state.ws = null;
        ws.close();
      }
      if (state.term) state.term.clear();
      window.history.replaceState(
        null,
        "",
        state.activeId ? `/sessions/${encodeURIComponent(state.activeId)}?token=${encodeURIComponent(token)}` : `/dashboard?token=${encodeURIComponent(token)}`,
      );
    }
    render();
    if (wasActive && state.activeId) connect(state.activeId);
  }

  function ensureTerminal() {
    if (state.term) return;
    state.term = new Terminal({
      cursorBlink: true,
      convertEol: true,
      disableStdin: false,
      fontFamily: 'Menlo, "SFMono-Regular", Consolas, monospace',
      fontSize: Math.round(state.baseFontSize * state.zoom),
      scrollback: 5000,
      theme: {
        background: "#0e1117",
        foreground: "#e7eaf0",
        cursor: "#62c6a4",
      },
    });
    state.term.open(els.terminal);
    state.term.onData((data) => {
      sendRaw(normalizePtyInput(data));
    });
    applyZoom();
  }

  function connect(sessionId) {
    ensureTerminal();
    if (state.ws) state.ws.close();
    state.term.clear();
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    state.ws = new WebSocket(
      `${protocol}//${window.location.host}/ws/sessions/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`,
    );

    state.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "hello") {
        syncTerminalSize(message.session);
        state.term.clear();
        if (message.historyText) {
          state.term.write(message.historyText);
        } else if (message.snapshot && message.snapshot.text) {
          state.term.write(message.snapshot.text.replace(/\n/g, "\r\n"));
        }
      } else if (message.type === "output") {
        state.term.write(message.data);
      } else if (message.type === "status") {
        const idx = state.sessions.findIndex((session) => session.id === message.session.id);
        if (idx >= 0) state.sessions[idx] = message.session;
        syncTerminalSize(message.session);
        renderActiveHeader();
        renderSessions();
      } else if (message.type === "alert") {
        state.alerts.unshift(message.alert);
        renderAlerts();
      } else if (message.type === "deleted" && message.sessionId) {
        removeSession(message.sessionId);
      }
    });

    state.ws.addEventListener("close", () => {
      setTimeout(() => {
        if (state.activeId === sessionId) connect(sessionId);
      }, 1500);
    });
  }

  function syncTerminalSize(session) {
    if (!state.term || !session || !session.cols || !session.rows) return;
    if (state.term.cols === session.cols && state.term.rows === session.rows) return;
    state.term.resize(session.cols, session.rows);
  }

  function applyZoom() {
    if (!state.term) return;
    state.zoom = Math.min(2, Math.max(0.5, state.zoom));
    localStorage.setItem("agentdesk_terminal_zoom", String(state.zoom));
    state.term.options.fontSize = Math.round(state.baseFontSize * state.zoom);
    els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    state.term.refresh(0, state.term.rows - 1);
  }

  function sendRaw(data) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
    state.ws.send(JSON.stringify({ type: "input", data }));
  }

  function normalizePtyInput(value) {
    return value.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
  }

  function textareaValueToPtyInput(value) {
    const data = normalizePtyInput(value);
    return data.endsWith("\r") ? data : `${data}\r`;
  }

  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = els.input.value;
    if (!value) return;
    sendRaw(textareaValueToPtyInput(value));
    els.input.value = "";
  });

  els.input.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      els.form.requestSubmit();
    }
  });

  document.querySelectorAll("[data-send]").forEach((button) => {
    button.addEventListener("click", () => {
      const encoded = button.getAttribute("data-send") || "";
      sendRaw(JSON.parse(`"${encoded.replace(/"/g, '\\"')}"`));
    });
  });

  els.zoomOut.addEventListener("click", () => {
    state.zoom -= 0.1;
    applyZoom();
  });

  els.zoomIn.addEventListener("click", () => {
    state.zoom += 0.1;
    applyZoom();
  });

  els.zoomReset.addEventListener("click", () => {
    state.zoom = 1;
    applyZoom();
  });

  els.mute.addEventListener("click", async () => {
    const session = activeSession();
    if (!session) return;
    await fetchJson(`/api/sessions/${encodeURIComponent(session.id)}/mute`, {
      method: "POST",
      body: JSON.stringify({ muted: !session.muteNotifications }),
    });
    await refresh();
  });

  els.kill.addEventListener("click", async () => {
    const session = activeSession();
    if (!session) return;
    await fetchJson(`/api/sessions/${encodeURIComponent(session.id)}/kill`, {
      method: "POST",
      body: "{}",
    });
    await refresh();
  });

  els.settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    els.settingsStatus.textContent = "Saving";
    try {
      const result = await fetchJson("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          publicBaseUrl: els.publicUrl.value,
          wecomWebhookUrl: els.wecom.value,
          notificationsEnabled: els.notifications.checked,
        }),
      });
      els.publicUrl.value = result.publicBaseUrl || els.publicUrl.value;
      els.wecom.value = result.wecomWebhookUrl || els.wecom.value;
      els.notifications.checked = Boolean(result.notificationsEnabled);
      els.settingsStatus.textContent = "Saved";
      await refresh();
    } catch (error) {
      els.settingsStatus.textContent = error.message;
    }
  });

  refresh();
  fetchJson("/api/settings")
    .then((settings) => {
      els.publicUrl.value = settings.publicBaseUrl || "";
      els.wecom.value = settings.wecomWebhookUrl || "";
      els.notifications.checked = Boolean(settings.notificationsEnabled);
    })
    .catch(() => undefined);
  setInterval(refresh, 3000);
})();

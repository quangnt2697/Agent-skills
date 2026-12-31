/**
 * discord-gateway.js — Kết nối Discord Gateway WebSocket v10 (Node.js thuần, không cần thư viện ngoài).
 * Hỗ trợ Heartbeat, Identify, Resume, và tự động reconnect khi đứt kết nối.
 */

const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
// Intents: GUILDS (1 << 0) | GUILD_MESSAGES (1 << 9) | MESSAGE_CONTENT (1 << 15) = 33281
const DEFAULT_INTENTS = (1 << 0) | (1 << 9) | (1 << 15);

export class DiscordGatewayClient {
  constructor({ botToken, intents = DEFAULT_INTENTS, onDispatch, onReady, onError, WebSocketImpl, baseReconnectDelayMs = 1500 }) {
    this.botToken = botToken;
    this.intents = intents;
    this.onDispatch = onDispatch;
    this.onReady = onReady;
    this.onError = onError || ((err) => console.error('[discord-gateway]', err.message));
    this.WebSocketImpl = WebSocketImpl || WebSocket;
    this.baseReconnectDelayMs = Number(baseReconnectDelayMs) || 1500;

    this.ws = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.heartbeatAcked = true;
    this.seq = null;
    this.sessionId = null;
    this.resumeGatewayUrl = null;
    this.stopped = false;
    this.reconnectAttempts = 0;
  }

  start() {
    this.stopped = false;
    this._connect(this.resumeGatewayUrl || GATEWAY_URL);
  }

  stop() {
    this.stopped = true;
    this._clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const activeWs = this.ws;
      this.ws = null;
      try { activeWs.close(1000, 'Graceful shutdown'); } catch (_) {}
    }
  }

  isHealthy() {
    const openState = this.WebSocketImpl.OPEN ?? 1;
    return Boolean(!this.stopped && this.ws && this.ws.readyState === openState && this.heartbeatAcked);
  }

  _clearHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _scheduleReconnect(url, delayMs) {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect(url);
    }, delayMs);
  }

  _forceReconnect(ws, reason) {
    if (this.ws !== ws) return;
    this.ws = null;
    this._clearHeartbeat();
    try { ws.close(4000, reason); } catch (_) {}
    if (this.stopped) return;
    this.reconnectAttempts += 1;
    // Nếu resume lỗi nhiều lần liên tiếp -> bỏ session cũ để IDENTIFY mới trên GATEWAY_URL gốc
    if (this.reconnectAttempts >= 3) {
      this.sessionId = null;
      this.seq = null;
      this.resumeGatewayUrl = null;
    }
    const delayMs = Math.min(30000, this.baseReconnectDelayMs * Math.pow(2, Math.min(this.reconnectAttempts, 4)));
    this._scheduleReconnect(this.resumeGatewayUrl || GATEWAY_URL, delayMs);
  }

  _send(op, d) {
    const openState = this.WebSocketImpl.OPEN ?? 1;
    if (this.ws && this.ws.readyState === openState) {
      this.ws.send(JSON.stringify({ op, d }));
    }
  }

  _connect(url) {
    if (this.stopped) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prevWs = this.ws;
      this.ws = null;
      try { prevWs.close(4000, 'Superseded by new connection'); } catch (_) {}
    }
    const ws = new this.WebSocketImpl(url);
    this.ws = ws;
    this.heartbeatAcked = true;

    ws.addEventListener('message', async (event) => {
      if (this.ws !== ws) return;
      let payload;
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }

      const { op, t, d, s } = payload;
      if (s !== null && s !== undefined) this.seq = s;

      // OP 11: HEARTBEAT ACK
      if (op === 11) {
        this.heartbeatAcked = true;
        return;
      }

      // OP 10: HELLO -> bắt đầu heartbeat & gửi IDENTIFY hoặc RESUME
      if (op === 10) {
        const intervalMs = d?.heartbeat_interval || 41250;
        this._clearHeartbeat();
        this.heartbeatAcked = true;
        this.heartbeatTimer = setInterval(() => {
          if (this.ws !== ws) return;
          if (!this.heartbeatAcked) {
            this.onError(new Error('Discord Gateway không phản hồi Heartbeat ACK — tự động kết nối lại'));
            this._forceReconnect(ws, 'Heartbeat ACK timeout');
            return;
          }
          this.heartbeatAcked = false;
          this._send(1, this.seq);
        }, intervalMs);

        if (this.sessionId && this.seq !== null) {
          this._send(6, {
            token: this.botToken,
            session_id: this.sessionId,
            seq: this.seq
          });
        } else {
          this._send(2, {
            token: this.botToken,
            intents: this.intents,
            properties: {
              os: process.platform,
              browser: 'agent-skills-discord-support',
              device: 'agent-skills-discord-support'
            }
          });
        }
        return;
      }

      // OP 7: RECONNECT
      if (op === 7) {
        this._forceReconnect(ws, 'Reconnect requested');
        return;
      }

      // OP 9: INVALID SESSION -> ngắt socket cũ và đặt lịch reconnect ngay
      if (op === 9) {
        if (!d) {
          this.sessionId = null;
          this.seq = null;
          this.resumeGatewayUrl = null;
        }
        this._forceReconnect(ws, 'Invalid session');
        return;
      }

      // OP 0: DISPATCH
      if (op === 0) {
        if (t === 'READY') {
          this.reconnectAttempts = 0;
          this.sessionId = d?.session_id || null;
          this.resumeGatewayUrl = d?.resume_gateway_url
            ? `${d.resume_gateway_url}/?v=10&encoding=json`
            : null;
          if (typeof this.onReady === 'function') this.onReady(d);
          return;
        }
        if (t === 'RESUMED') {
          this.reconnectAttempts = 0;
        }
        if (typeof this.onDispatch === 'function') {
          try {
            await this.onDispatch(t, d);
          } catch (err) {
            this.onError(err);
          }
        }
      }
    });

    ws.addEventListener('close', (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._clearHeartbeat();
      if (this.stopped) return;
      // 4004 = Authentication failed, 4014 = Disallowed intent
      if (event.code === 4004 || event.code === 4014) {
        this.onError(new Error(`Discord Gateway đóng kết nối (code ${event.code}): kiểm tra DISCORD_BOT_TOKEN và MESSAGE CONTENT INTENT`));
        return;
      }
      this.reconnectAttempts += 1;
      if (this.reconnectAttempts >= 3) {
        this.sessionId = null;
        this.seq = null;
        this.resumeGatewayUrl = null;
      }
      const delayMs = Math.min(30000, this.baseReconnectDelayMs * Math.pow(2, Math.min(this.reconnectAttempts, 4)));
      this._scheduleReconnect(this.resumeGatewayUrl || GATEWAY_URL, delayMs);
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.onError(new Error('Lỗi kết nối WebSocket Discord Gateway'));
    });
  }
}

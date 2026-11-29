/* 手机版局域网自习房 · 成员端
 *
 * 为什么不走浏览器：房间是电脑版用裸 TCP 行协议开的服务（src/study-room.js），
 * WebView 里既不能监听端口、也连不上裸 TCP，只有 HTTP/WebSocket。
 * 所以把 socket 下沉到原生插件 LanRoom（LanTcp.java），
 * 这一层只负责协议语义，和电脑版成员端的逻辑一一对应。
 *
 * 协议（每行一条 JSON）：
 *   → {type:'probe', code}                       ← {type:'info'|'error', ...}
 *   → {type:'join', code, name, avatar, cred}    ← {type:'welcome', yourId, roomType, funEndsAt, chat, mutes}
 *   → state / chat / reaction / camFrame / shareFrame / bye
 *   ← snapshot / chat / reaction / mute / unmute / chatDenied / funEnded / camFrame / shareFrame
 */
'use strict';

window.PQRoom = (function () {
  const DEFAULT_PORT = 48765;
  const JOIN_TIMEOUT = 5000;

  /* 娱乐房入场费：按剩余时长每 30 分钟 15 分，最低 15、最高 60（与电脑版一致） */
  const funJoinFee = (leftMinutes) => Math.min(60, Math.max(15, Math.ceil(leftMinutes / 30) * 15));

  let plugin = null;
  let pluginChecked = false;
  let bound = false;
  let listeners = [];
  let mode = 'none'; // none | client
  let conn = { ip: '', port: DEFAULT_PORT, code: '' };
  let myId = '';
  let roomType = 'study';
  let funEndsAt = 0;
  let members = [];
  let chat = [];
  let mutes = [];
  let waiting = null; // 等待 welcome / error 的 resolver

  function getPlugin() {
    if (pluginChecked) return plugin;
    pluginChecked = true;
    try {
      if (window.Capacitor && typeof window.Capacitor.registerPlugin === 'function') {
        plugin = window.Capacitor.registerPlugin('LanRoom');
      }
    } catch (e) {
      plugin = null;
    }
    return plugin;
  }

  function available() {
    return !!getPlugin();
  }

  function emit(evt) {
    listeners.forEach((cb) => {
      try {
        cb(evt);
      } catch (e) {
        console.error('[room] 事件处理出错', e);
      }
    });
  }

  function bind() {
    if (bound) return;
    const p = getPlugin();
    if (!p || typeof p.addListener !== 'function') return;
    bound = true;
    try {
      p.addListener('line', (ev) => handleLine(ev && ev.line));
      p.addListener('closed', (ev) => onClosed(ev && ev.reason));
    } catch (e) {
      bound = false;
    }
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve(null);
      }, ms);
      promise.then((v) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v);
      });
    });
  }

  /* ---------- 收包 ---------- */

  function handleLine(raw) {
    if (!raw) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'welcome') {
      myId = msg.yourId || '';
      roomType = msg.roomType === 'fun' ? 'fun' : 'study';
      funEndsAt = Number(msg.funEndsAt) || 0;
      chat = Array.isArray(msg.chat) ? msg.chat.slice(-40) : [];
      mutes = Array.isArray(msg.mutes) ? msg.mutes.slice() : [];
      // 语音门票：房主签发的 LiveKit 连接信息（没配置语音时没有这个字段）
      if (msg.livekit && msg.livekit.url && msg.livekit.token) {
        emit({ type: 'livekit', url: msg.livekit.url, token: msg.livekit.token, room: msg.livekit.room });
      }
      if (waiting) waiting(msg);
      return;
    }
    if (msg.type === 'error') {
      if (waiting) waiting(msg);
      return;
    }
    if (mode !== 'client') return;

    switch (msg.type) {
      case 'snapshot':
        members = (msg.members || []).map((m) => ({ ...m, st: m.state || m.st || {} }));
        roomType = msg.roomType === 'fun' ? 'fun' : roomType;
        funEndsAt = Number(msg.funEndsAt) || 0;
        mutes = Array.isArray(msg.mutes) ? msg.mutes : mutes;
        emit({ type: 'snapshot', members, roomType, funEndsAt, mutes, yourId: myId });
        break;
      case 'chat':
        if (msg.msg) {
          chat.push(msg.msg);
          if (chat.length > 200) chat.shift();
          emit({ type: 'chat', msg: msg.msg });
        }
        break;
      case 'reaction':
        emit({ type: 'reaction', emoji: msg.emoji, from: msg.from, text: msg.text });
        break;
      case 'mute':
        mutes.push({ id: msg.id, until: Date.now() + (Number(msg.seconds) || 60) * 1000, reason: msg.reason });
        emit({ type: 'mute', id: msg.id, name: msg.name, seconds: msg.seconds, reason: msg.reason });
        break;
      case 'unmute':
        mutes = mutes.filter((m) => m.id !== msg.id);
        emit({ type: 'unmute', id: msg.id });
        break;
      case 'chatDenied':
        emit({ type: 'chatDenied', reason: msg.reason, left: msg.left });
        break;
      case 'funEnded':
        funEndsAt = 0;
        emit({ type: 'funEnded', reason: msg.reason });
        break;
      case 'camFrame':
        emit({ type: 'camFrame', from: msg.from, d: msg.d });
        break;
      case 'shareFrame':
        emit({ type: 'shareFrame', from: msg.from, d: msg.d });
        break;
      default:
        break;
    }
  }

  function onClosed(reason) {
    const wasIn = mode === 'client';
    mode = 'none';
    myId = '';
    members = [];
    funEndsAt = 0;
    if (wasIn) emit({ type: 'closed', reason });
  }

  /* ---------- 发包 ---------- */

  function write(obj) {
    const p = getPlugin();
    if (!p || mode !== 'client') return false;
    try {
      p.write({ line: JSON.stringify(obj) });
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 对外 ---------- */

  async function probe(opts = {}) {
    const p = getPlugin();
    if (!p) return { ok: false, message: '这个安装包缺少局域网组件，请装最新版 APK' };
    const ip = String(opts.ip || '').trim();
    const port = Number(opts.port) || DEFAULT_PORT;
    const code = String(opts.code || '').trim();
    if (!ip) return { ok: false, message: '请填写房主的 IP' };

    let res;
    try {
      res = await p.request({ host: ip, port, line: JSON.stringify({ type: 'probe', code }), timeout: 3500 });
    } catch (e) {
      return { ok: false, message: '连不上，请检查 IP 和网络' };
    }
    if (!res || !res.ok) return { ok: false, message: (res && res.message) || '连不上，请检查 IP 和网络' };

    let info;
    try {
      info = JSON.parse(res.line);
    } catch (e) {
      return { ok: false, message: '对方返回了无法识别的内容' };
    }
    if (info.type === 'error') return { ok: false, message: info.message || '加入失败' };
    if (info.type !== 'info') return { ok: false, message: '对方不是可加入的房间' };

    const leftMin = info.funEndsAt ? Math.max(1, Math.ceil((info.funEndsAt - Date.now()) / 60000)) : 0;
    const fee = info.roomType === 'fun' && leftMin ? funJoinFee(leftMin) : 0;
    let points = 0;
    try {
      points = (data && data.profile && data.profile.points) || 0;
    } catch (e) {}
    return {
      ok: true,
      roomType: info.roomType,
      code: info.code || code,
      funEndsAt: Number(info.funEndsAt) || 0,
      leftMin,
      fee,
      points,
      enough: points >= fee,
      members: Number(info.members) || 0,
    };
  }

  async function join(opts = {}) {
    const p = getPlugin();
    if (!p) return { ok: false, message: '这个安装包缺少局域网组件，请装最新版 APK' };
    const ip = String(opts.ip || '').trim();
    const port = Number(opts.port) || DEFAULT_PORT;
    const code = String(opts.code || '').trim();
    if (!ip || !code) return { ok: false, message: '请填写 IP 和房间码' };

    await leave(true);
    bind();
    conn = { ip, port, code };

    let opened;
    try {
      opened = await p.open({ host: ip, port, timeout: 4000 });
    } catch (e) {
      opened = { ok: false };
    }
    if (!opened || !opened.ok) {
      mode = 'none';
      return { ok: false, message: (opened && opened.message) || '连不上，请检查 IP 和网络' };
    }

    mode = 'client';
    const wait = new Promise((resolve) => {
      waiting = resolve;
    });
    write({
      type: 'join',
      code,
      name: String(opts.name || '同学').slice(0, 12),
      avatar: String(opts.avatar || '🙂').slice(0, 4),
      cred: opts.cred || null,
    });

    const first = await withTimeout(wait, JOIN_TIMEOUT);
    waiting = null;
    if (!first) {
      await leave(true);
      return { ok: false, message: '房主没有响应，请检查房间码' };
    }
    if (first.type === 'error') {
      await leave(true);
      return { ok: false, message: first.message || '加入失败' };
    }
    return { ok: true, yourId: myId, code, type: roomType, funEndsAt, chat: chat.slice() };
  }

  async function leave(silent) {
    const p = getPlugin();
    const wasIn = mode === 'client';
    if (wasIn) {
      try {
        p.write({ line: JSON.stringify({ type: 'bye' }) });
      } catch (e) {}
    }
    mode = 'none';
    waiting = null;
    if (p) {
      try {
        await p.close();
      } catch (e) {}
    }
    myId = '';
    members = [];
    funEndsAt = 0;
    chat = [];
    mutes = [];
    if (wasIn && !silent) emit({ type: 'closed', reason: 'self' });
    return { ok: true };
  }

  function sendState(state) {
    return { ok: write({ type: 'state', state: state || {} }) };
  }

  function sendChat(text) {
    const clean = String(text == null ? '' : text).replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!clean) return { ok: false };
    if (mode !== 'client') return { ok: false, message: '还没进房间' };
    return { ok: write({ type: 'chat', text: clean }) };
  }

  function sendReaction(emoji) {
    if (mode !== 'client') return { ok: false };
    return { ok: write({ type: 'reaction', emoji: String(emoji || '👍').slice(0, 4) }) };
  }

  function sendCamFrame(d) {
    const data = String(d || '');
    if (!data || data.length > 120000) return { ok: false };
    return { ok: write({ type: 'camFrame', d: data }) };
  }

  function sendShareFrame(d) {
    const data = String(d || '');
    if (!data || data.length > 2000000) return { ok: false };
    return { ok: write({ type: 'shareFrame', d: data }) };
  }

  function status() {
    const inRoom = mode !== 'none';
    let allowUntil = 0;
    try {
      allowUntil = (data && data.guardian && data.guardian.allowUntil) || 0;
    } catch (e) {}
    return {
      inRoom,
      isHost: false,
      role: inRoom ? 'member' : '',
      code: inRoom ? conn.code : '',
      ip: inRoom ? conn.ip : null,
      port: inRoom ? conn.port : null,
      type: roomType,
      funEndsAt,
      funAllowUntil: Math.max(allowUntil, funEndsAt),
      myId,
      members: members.map((m) => ({ id: m.id, name: m.name, avatar: m.avatar, st: m.st || m.state || {} })),
      messages: chat.slice(-30),
    };
  }

  function onRoom(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.push(cb);
    bind();
    return () => {
      listeners = listeners.filter((x) => x !== cb);
    };
  }

  return {
    available,
    probe,
    join,
    leave,
    sendState,
    sendChat,
    sendReaction,
    sendCamFrame,
    sendShareFrame,
    status,
    onRoom,
  };
})();

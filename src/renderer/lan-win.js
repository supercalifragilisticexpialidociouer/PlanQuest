'use strict';

/* 局域网联机独立窗口（与异地联机同款窗口，无 emoji）
 * 只走本机局域网：房主 IP + 房间码加入；娱乐房按里程兑换时长。 */

const LAN = {
  state: null,
  type: 'study',
  minutes: 30,
  members: [],
  chat: [],
  companion: false,
  hasPassword: false,
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, sub, warn) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast' + (warn ? ' warn' : '');
  el.innerHTML = '<span class="ti">' + (warn ? '!' : '✓') + '</span><div class="tc"><div class="tt">' + esc(msg) + '</div>'
    + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div><span class="tbar"></span>';
  root.appendChild(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 2600);
}
window.toast = toast;

const costOf = (m) => Math.ceil(Number(m || 30) / 10) * 15;

function render() {
  const body = document.getElementById('lan-body');
  if (!body) return;
  const room = (LAN.state && LAN.state.room) || {};
  const points = (LAN.state && LAN.state.profile && LAN.state.profile.points) || 0;
  if (room.inRoom) {
    const isHost = !!room.isHost;
    const fun = room.type === 'fun';
    const mins = fun && room.funEndsAt ? Math.max(0, Math.ceil((room.funEndsAt - Date.now()) / 60000)) : 0;
    body.innerHTML = `
      <div class="nbox">
        <div class="pair-head" style="border-bottom:none;padding-bottom:0">
          <span class="pair-room">房间 <b>${esc(room.code || '—')}</b></span>
          <span class="pair-badge ${fun ? 'fun' : ''}">${fun ? '娱乐房' : '自习房'}</span>
          ${isHost && room.ip ? `<span class="pair-n">房主 IP <b>${esc(room.ip)}</b></span>` : ''}
          <span class="pair-n">${LAN.members.length} 人</span>
          ${fun ? `<span class="meet-fun" id="lan-fun-left">${mins} 分钟</span>` : ''}
          <div class="meet-actions" style="margin-left:auto">
            ${isHost ? '<button class="mbtn" data-lan="companion" title="拉阿刺陪聊"' + (LAN.companion ? ' disabled' : '') + '>' + (LAN.companion ? '阿刺已在房' : '拉阿刺陪聊') + '</button>' : ''}
            <button class="mbtn" data-lan="copy" title="复制房间信息">复制房间信息</button>
            <button class="mbtn danger" data-lan="leave" title="退出房间">退出</button>
          </div>
        </div>
      </div>
      <div class="meet-stage" id="lan-stage">
        ${LAN.members.map((m) => `
          <div class="mtile">
            <div class="mtile-body"><div class="mtile-ph"><span class="mtile-av">${esc(String(m.name || '成员').slice(0, 1))}</span></div></div>
            <div class="mtile-bar"><span class="mtile-name">${esc(m.name || '成员')}${m.id === 'host' ? '（房主）' : ''}${m.ai ? '（陪聊）' : ''}</span><span class="mtile-st">在场</span></div>
          </div>`).join('')}
      </div>
      <div class="nbox">
        <div class="nbox-t">房间聊天</div>
        <div class="meet-chat" id="lan-chat">${LAN.chat.map((m) => `<div class="meet-msg ${m.mine ? 'mine' : ''}"><span class="mm-from">${esc(m.name)}</span><span class="mm-text">${esc(m.text)}</span></div>`).join('') || '<div class="meet-tip">还没有消息，打个招呼吧</div>'}</div>
        <div class="meet-row">
          <input class="input" id="lan-chat-input" placeholder="说点什么…（回车发送）" maxlength="200" />
          <button class="btn small" data-lan="send">发送</button>
        </div>
      </div>`;
    const chatBox = document.getElementById('lan-chat');
    if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;
  } else {
    const c = costOf(LAN.minutes);
    body.innerHTML = `
      <div class="nbox">
        <div class="nbox-t">开始一场局域网自习</div>
        <div class="lobby-cards">
          <div class="lobby-card">
            <div class="lobby-t">我来主持</div>
            <p class="lobby-d">你当房主，同一 WiFi 下的朋友凭房主 IP 和房间码加入。</p>
            <div class="lobby-types">
              <button class="seg ${LAN.type === 'study' ? 'on' : ''}" data-lan="type" data-type="study">自习房</button>
              <button class="seg ${LAN.type === 'fun' ? 'on' : ''}" data-lan="type" data-type="fun">娱乐房</button>
            </div>
            <div class="lobby-fun" id="lan-fun" style="display:${LAN.type === 'fun' ? '' : 'none'}">
              <input type="range" id="lan-min" min="10" max="120" step="10" value="${LAN.minutes}" class="range"/>
              <div class="lobby-fun-row"><b id="lan-min-val">${LAN.minutes}</b> 分钟 · 消耗 <b id="lan-cost">${c}</b> 里程 · 余额 <b>${points}</b></div>
            </div>
            <button class="btn" data-lan="create">${LAN.type === 'fun' ? '兑换并开房' : '创建房间'}</button>
          </div>
          <div class="lobby-card">
            <div class="lobby-t">我要加入</div>
            <p class="lobby-d">输入房主的 IP 和房间码，加入同一 WiFi 内的房间。</p>
            <div style="display:flex;gap:8px;margin-bottom:10px">
              <input class="input" id="lan-ip" placeholder="房主 IP，如 192.168.1.6" style="flex:1"/>
              <input class="input" id="lan-code" placeholder="房间码" maxlength="4" style="width:90px"/>
            </div>
            <button class="btn ghost" data-lan="join">加入房间</button>
          </div>
        </div>
      </div>
      <div class="nbox">
        <div class="nbox-t">连接方式说明</div>
        <p class="nbox-hint" style="margin-top:0">
          <b>同一 WiFi 局域网直连</b>：房主创建房间后，把窗口里显示的房主 IP 和 4 位房间码告诉朋友即可加入。
          不经过任何服务器，不消耗流量；娱乐房按每 10 分钟 15 里程兑换时长，灰名单应用放行、黑名单仍强制关闭。
        </p>
      </div>`;
  }
  bind();
}

function bind() {
  const body = document.getElementById('lan-body');
  if (!body) return;
  body.querySelectorAll('[data-lan]').forEach((b) => {
    b.onclick = async () => {
      const act = b.dataset.lan;
      try {
        if (act === 'type') {
          LAN.type = b.dataset.type;
          render();
        } else if (act === 'create') {
          b.disabled = true;
          const info = LAN.type === 'fun' ? { type: 'fun', minutes: LAN.minutes } : { type: 'study' };
          const res = await window.api.roomCreate(info);
          b.disabled = false;
          if (res && res.ok) {
            LAN.state = await window.api.getState();
            LAN.members = [{
              id: 'host',
              name: (LAN.state.profile && LAN.state.profile.name) || '我',
              state: {},
            }];
            LAN.companion = false;
            toast('房间已创建', '房间码 ' + res.code + ' · IP ' + (res.ip || ''));
            render();
          } else toast((res && res.message) || '创建失败', '', true);
        } else if (act === 'join') {
          const ip = (document.getElementById('lan-ip').value || '').trim();
          const code = (document.getElementById('lan-code').value || '').trim();
          if (!ip || !code) return toast('请填写 IP 和房间码', '', true);
          b.disabled = true;
          const res = await window.api.roomJoin({ ip, port: 48765, code });
          b.disabled = false;
          if (res && res.ok) {
            LAN.state = await window.api.getState();
            toast('已加入房间', '房间码 ' + (res.code || code));
            render();
          } else toast((res && res.message) || '加入失败', '', true);
        } else if (act === 'leave') {
          await window.api.roomLeave();
          LAN.state = await window.api.getState();
          LAN.members = [];
          LAN.chat = [];
          LAN.companion = false;
          render();
        } else if (act === 'companion') {
          const res = await window.api.roomCompanion(true);
          if (res && res.ok) {
            LAN.companion = true;
            toast('阿刺进房了', res.message || '');
            render();
          } else toast((res && res.message) || '拉入失败', '', true);
        } else if (act === 'copy') {
          const room = (LAN.state && LAN.state.room) || {};
          const text = 'BestirDawn 局域网房间\n房主 IP：' + (room.ip || '') + '\n房间码：' + (room.code || '');
          try { await navigator.clipboard.writeText(text); toast('已复制房间信息'); }
          catch (_) { toast('房间信息', text); }
        } else if (act === 'send') {
          const inp = document.getElementById('lan-chat-input');
          const text = (inp && inp.value || '').trim();
          if (!text) return;
          const res = await window.api.roomChat(text);
          if (res && res.ok !== false) {
            if (inp) inp.value = '';
            LAN.chat.push({ name: '我', text, mine: true });
            render();
          } else toast((res && res.message) || '发送失败', '', true);
        }
      } catch (e) {
        toast('操作失败', String(e && e.message || e), true);
      }
    };
  });
  const rng = document.getElementById('lan-min');
  if (rng) {
    rng.oninput = () => {
      LAN.minutes = Number(rng.value);
      const v = document.getElementById('lan-min-val');
      const c = document.getElementById('lan-cost');
      if (v) v.textContent = LAN.minutes;
      if (c) c.textContent = costOf(LAN.minutes);
    };
  }
  const inp = document.getElementById('lan-chat-input');
  if (inp) inp.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const btn = body.querySelector('[data-lan="send"]');
      if (btn) btn.click();
    }
  };
}

async function boot() {
  const q = new URLSearchParams(location.search);
  LAN.type = q.get('type') === 'fun' ? 'fun' : 'study';
  try {
    LAN.state = await window.api.getState();
    const th = LAN.state && LAN.state.settings && LAN.state.settings.theme === 'light' ? 'light' : 'dark';
    document.body.dataset.theme = th;
  } catch (_) {
    document.body.dataset.theme = 'dark';
  }
  try {
    window.api.onState((s) => { LAN.state = s; render(); });
    window.api.onRoom((evt) => {
      if (!evt) return;
      if (evt.type === 'snapshot') {
        LAN.members = Array.isArray(evt.members) ? evt.members : [];
        LAN.companion = LAN.members.some((m) => m.ai || m.id === 'aci');
        const room = (LAN.state && LAN.state.room) || {};
        if (room.inRoom) render();
      } else if (evt.type === 'chat') {
        LAN.chat.push({ name: evt.name || '成员', text: evt.text || '', mine: false });
        const box = document.getElementById('lan-chat');
        if (box) render();
      }
    });
    const peers = await window.api.roomPeers();
    if (peers && peers.length) LAN.peers = peers;
  } catch (_) {}
  render();
  const full = document.getElementById('page-full');
  if (full) full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (_) {}
  };
}

window.addEventListener('DOMContentLoaded', boot);

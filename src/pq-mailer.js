'use strict';

/*
 * pq-mailer —— 极简 SMTP 客户端（Node 内置 net/tls，零依赖）
 * 仅用于「守护密码熔断」的验证码 / 每日提醒邮件。
 * 服务器、账号、授权码都由用户自己填，邮件从用户本机直发，
 * 不经过 PlanQuest 的任何服务器，也不保存邮件正文。
 */

const net = require('node:net');
const tls = require('node:tls');

function mimeHeader(text) {
  return '=?UTF-8?B?' + Buffer.from(String(text || ''), 'utf8').toString('base64') + '?=';
}

function buildMessage(cfg, to, subject, text) {
  const from = String(cfg.from || cfg.user || '').trim();
  const body = String(text || '').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  // 点开头的行要转义，避免被 SMTP 当成结束符
  const stuffed = body.split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
  const date = new Date().toUTCString();
  return [
    'From: ' + from,
    'To: ' + to,
    'Subject: ' + mimeHeader(subject),
    'Date: ' + date,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    'X-Mailer: PlanQuest Local Mailer',
    '',
    stuffed,
    '',
  ].join('\r\n');
}

/**
 * 发送一封邮件。
 * cfg: { host, port, secure(true=465隐式TLS / false=587 STARTTLS), user, pass, from }
 * 返回 Promise<{ ok, error }>
 */
function sendMail(cfg, to, subject, text, timeoutMs) {
  return new Promise((resolve) => {
    const host = String((cfg && cfg.host) || '').trim();
    const port = Number((cfg && cfg.port) || 0) || (cfg && cfg.secure ? 465 : 587);
    const user = String((cfg && cfg.user) || '').trim();
    const pass = String((cfg && cfg.pass) || '');
    const from = String((cfg && cfg.from) || user || '').trim();
    if (!host) return resolve({ ok: false, error: '未填写 SMTP 服务器' });
    if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(to))) return resolve({ ok: false, error: '收件邮箱格式不对' });

    let sock = null;
    let buf = '';
    let ehloResp = '';
    let stage = 0;
    let authStep = 0;
    let done = false;

    const finish = (ok, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (sock) {
          sock.removeAllListeners('data');
          sock.end();
          sock.destroy();
        }
      } catch (_) {}
      resolve({ ok: !!ok, error: String(error || '') });
    };
    const timer = setTimeout(() => finish(false, '连接或发送超时'), Number(timeoutMs) || 20000);
    const write = (line) => {
      try {
        sock.write(line + '\r\n');
      } catch (_) {
        finish(false, '网络写入失败');
      }
    };
    const codeOf = (line) => {
      const m = String(line).match(/^(\d{3})/);
      return m ? Number(m[1]) : 0;
    };

    function onData(chunk) {
      buf += chunk.toString('utf8');
      let i;
      while (!done && (i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (!/^\d{3}[- ]/.test(line)) continue;
        if (line[3] === '-') {
          ehloResp += line + '\n';
          continue; // 多行响应，等最后一行
        }
        ehloResp += line;
        handle(line, codeOf(line));
        ehloResp = '';
      }
    }

    function handle(line, c) {
      if (c >= 400) return finish(false, line.slice(4) || 'SMTP 错误 ' + c);
      switch (stage) {
        case 0: // 220 greeting
          stage = 1;
          write('EHLO PlanQuest');
          break;
        case 1: // EHLO 响应
          if (!cfg.secure && /STARTTLS/i.test(ehloResp)) {
            stage = 2;
            write('STARTTLS');
          } else if (user) {
            stage = 4;
            authStep = 0;
            write('AUTH LOGIN');
          } else {
            stage = 5;
            write('MAIL FROM:<' + from + '>');
          }
          break;
        case 2: // 220，开始升级 TLS
          try {
            sock.removeAllListeners('data');
            const raw = sock;
            const secureSock = tls.connect(
              { socket: raw, servername: host, rejectUnauthorized: false },
              () => {}
            );
            secureSock.on('data', onData);
            secureSock.on('error', (e) => finish(false, 'TLS 失败：' + (e && e.message)));
            secureSock.on('close', () => finish(false, '连接在发送完成前关闭'));
            sock = secureSock;
            stage = 3;
            write('EHLO PlanQuest');
          } catch (e) {
            finish(false, 'TLS 失败：' + (e && e.message));
          }
          break;
        case 3: // TLS 后重新 EHLO
          if (user) {
            stage = 4;
            authStep = 0;
            write('AUTH LOGIN');
          } else {
            stage = 5;
            write('MAIL FROM:<' + from + '>');
          }
          break;
        case 4: // AUTH LOGIN 对话
          if (authStep === 0) {
            authStep = 1;
            write(Buffer.from(user, 'utf8').toString('base64'));
          } else if (authStep === 1) {
            authStep = 2;
            write(Buffer.from(pass, 'utf8').toString('base64'));
          } else {
            stage = 5;
            write('MAIL FROM:<' + from + '>');
          }
          break;
        case 5:
          stage = 6;
          write('RCPT TO:<' + to + '>');
          break;
        case 6:
          stage = 7;
          write('DATA');
          break;
        case 7: // 354，发送正文
          stage = 8;
          try {
            sock.write(buildMessage(cfg, to, subject, text) + '\r\n.\r\n');
          } catch (_) {
            finish(false, '正文写入失败');
          }
          break;
        case 8:
          stage = 9;
          write('QUIT');
          finish(true);
          break;
        default:
          finish(true);
      }
    }

    const opts = { host, port };
    if (cfg.secure) {
      sock = tls.connect({ ...opts, servername: host, rejectUnauthorized: false }, () => {});
    } else {
      sock = net.connect(opts);
    }
    sock.on('data', onData);
    sock.on('error', (e) => finish(false, '网络错误：' + (e && e.message)));
    sock.on('close', () => {
      if (!done && stage >= 8) finish(true);
      else finish(false, '连接在发送完成前关闭');
    });
  });
}

module.exports = { sendMail, buildMessage, mimeHeader };

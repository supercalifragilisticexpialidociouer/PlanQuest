'use strict';
/* SMTP 客户端单测：本地起一个假 SMTP 服务器，验证 EHLO/MAIL/RCPT/DATA/QUIT 全流程 */
const assert = require('node:assert');
const net = require('node:net');
const { sendMail, buildMessage } = require('../src/pq-mailer');

function startFakeSMTP(handler) {
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      let buf = '';
      const log = [];
      sock.write('220 fake ESMTP\r\n');
      let inData = false;
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) {
            if (line === '.') { inData = false; log.push('<DATA-END>'); sock.write('250 OK queued\r\n'); }
            else log.push('DATA:' + line.slice(0, 20));
            continue;
          }
          log.push(line);
          const cmd = line.split(' ')[0].toUpperCase();
          if (cmd === 'EHLO') sock.write('250-fake\r\n250 AUTH LOGIN PLAIN\r\n');
          else if (cmd === 'AUTH') sock.write('334 VXNlcm5hbWU6\r\n');
          else if (cmd === 'MAIL' || cmd === 'RCPT') sock.write('250 OK\r\n');
          else if (cmd === 'DATA') { inData = true; sock.write('354 End with <CRLF>.<CRLF>\r\n'); }
          else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
          else sock.write('250 OK\r\n');
        }
      });
      sock.on('error', () => {});
      handler && handler(sock, log);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  let pass = 0, fail = 0;
  const srv = await startFakeSMTP();
  const port = srv.address().port;

  console.log('== SMTP 客户端 ==');

  // 无认证
  const r1 = await sendMail({ host: '127.0.0.1', port, user: '', pass: '', from: 'pq@example.com' }, 'me@example.com', '测试主题', '正文第一行\n.点开头的一行');
  console.log((r1.ok ? '  PASS ' : '  FAIL ') + '无认证发送');
  r1.ok ? pass++ : fail++;
  if (!r1.ok) console.log('    ' + r1.error);

  // 正文点转义
  const msg = buildMessage({ from: 'pq@example.com' }, 'me@example.com', '主题', 'a\n.b');
  const okStuff = msg.indexOf('\r\n..b') >= 0;
  console.log((okStuff ? '  PASS ' : '  FAIL ') + '正文点开头被转义');
  okStuff ? pass++ : fail++;

  // UTF-8 主题编码
  const okMime = /Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/.test(msg);
  console.log((okMime ? '  PASS ' : '  FAIL ') + '中文主题 MIME 编码');
  okMime ? pass++ : fail++;

  // 空服务器
  const r2 = await sendMail({ host: '', port }, 'me@example.com', 'x', 'y');
  const okNoHost = r2.ok === false && /服务器/.test(r2.error);
  console.log((okNoHost ? '  PASS ' : '  FAIL ') + '未配置服务器时明确报错');
  okNoHost ? pass++ : fail++;

  // 收件人格式
  const r3 = await sendMail({ host: '127.0.0.1', port }, 'bad', 'x', 'y');
  const okBadTo = r3.ok === false && /邮箱格式/.test(r3.error);
  console.log((okBadTo ? '  PASS ' : '  FAIL ') + '收件人格式校验');
  okBadTo ? pass++ : fail++;

  srv.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

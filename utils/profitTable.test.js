/** Bảng lời theo phiên. Chạy: node --test utils/profitTable.test.js */
process.env.TELEGRAM_BOT_TOKEN = '1:test';
process.env.REPORT_BASE_URL = 'https://bao.cao';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const Group = require('../models/Group');
const Transaction = require('../models/Transaction');
const Config = require('../models/Config');
const MessageLog = require('../models/MessageLog');
const { buildProfitUrl, checkProfitLink } = require('./profitLink');
const { buildProfitSessions } = require('./profitSessions');
const { calculateProfit } = require('./profitReport');

const CHAT = '-1001';
const tx = (type, at, amount = 0, usdtAmount = 0) => ({ type, amount, usdtAmount, timestamp: new Date(at) });
const TXS = [
  tx('clear', '2026-12-20T02:00:00Z'),
  tx('deposit', '2026-12-20T03:00:00Z', 26000000, 980),
  tx('withdraw', '2026-12-20T16:59:00Z', -2600000, -100), // 23:59 ngày 20 giờ VN
  tx('deposit', '2026-12-20T17:01:00Z', 13000000, 490), // 00:01 ngày 21
  tx('clear', '2026-12-22T02:00:00Z'),
  tx('payment', '2026-12-22T03:00:00Z', 0, 5),
  tx('deposit', '2026-12-22T04:00:00Z', 1000000, 38)
];
const GROUP = {
  chatId: CHAT, title: 'Nhóm <A>', lastClearDate: new Date('2026-12-22T02:00:00Z'),
  totalVNDPlus: 1000001, totalVNDMinus: 0, totalUSDTPlus: 38.5, totalUSDTMinus: 0,
  perDepositFeeAmount: 0.1, perDepositFeeCurrency: 'USDT'
};

test('link: ký theo nhóm, hết hạn sau 24 giờ', () => {
  const url = new URL(buildProfitUrl(CHAT, 26500, 1000));
  const exp = url.searchParams.get('exp');
  const sig = url.searchParams.get('sig');
  assert.equal(url.origin + decodeURIComponent(url.pathname), `https://bao.cao/loi/${CHAT}`);
  assert.equal(checkProfitLink(CHAT, exp, sig, 2000), 'ok');
  assert.equal(checkProfitLink(CHAT, exp, sig, 1001 + 24 * 3600e3), 'expired');
  assert.equal(checkProfitLink('-1002', exp, sig, 2000), 'invalid');
  assert.equal(checkProfitLink(CHAT, String(Number(exp) + 1), sig, 2000), 'invalid');
  assert.equal(checkProfitLink(CHAT, exp, undefined, 2000), 'invalid');
  assert.equal(checkProfitLink(CHAT, [exp], [sig], 2000), 'invalid');
});

test('phiên: mới nhất trước, phiên đang mở lấy tổng của nhóm như /loi', () => {
  const [now, old] = buildProfitSessions(TXS, GROUP);
  assert.deepEqual([now.n, now.end, now.orders, now.totalVNDPlus, now.totalUSDTPlus, now.feeUsdt], [2, null, 1, 1000001, 38.5, 0.1]);
  assert.deepEqual([old.n, old.orders, old.totalVNDPlus, old.totalVNDMinus, old.totalUSDTPlus, old.totalUSDTMinus], [1, 3, 39000000, 2600000, 1470, 100]);
  assert.ok(Math.abs(old.feeUsdt - 0.3) < 1e-9);
});

test('chọn ngày: tính theo ngày Việt Nam, các ngày cộng lại đủ phiên', () => {
  const [a] = buildProfitSessions(TXS, GROUP, { from: '2026-12-20', to: '2026-12-20' });
  const [b] = buildProfitSessions(TXS, GROUP, { from: '2026-12-21', to: '2026-12-21' });
  assert.deepEqual([a.partial, a.orders, a.totalVNDPlus, a.totalVNDMinus], [true, 2, 26000000, 2600000]);
  assert.deepEqual([b.partial, b.orders, b.totalVNDPlus], [true, 1, 13000000]);
  assert.equal(buildProfitSessions(TXS, GROUP, { from: '2026-12-24', to: '' }).length, 0);
  const [cur] = buildProfitSessions(TXS, GROUP, { from: '2026-12-22', to: '2026-12-22' });
  assert.deepEqual([cur.partial, cur.totalVNDPlus], [false, 1000001]);
});

test('nhóm có tổng nhưng không còn giao dịch vẫn có dòng đang mở', () => {
  const rows = buildProfitSessions([], GROUP);
  assert.deepEqual([rows.length, rows[0].start, rows[0].totalVNDPlus], [1, null, 1000001]);
});

test('phí VND chưa có /d2: chưa tính phí', () => {
  const [row] = buildProfitSessions(TXS, { ...GROUP, perDepositFeeAmount: 3000, perDepositFeeCurrency: 'VND' });
  assert.equal(row.feeUsdt, 0);
  const [ok] = buildProfitSessions(TXS, { ...GROUP, perDepositFeeAmount: 3000, perDepositFeeCurrency: 'VND', wexchangeRate: 30000 });
  assert.ok(Math.abs(ok.feeUsdt - 0.1) < 1e-9);
});

test('trang web: chặn link sai, hiện bảng, an toàn với tên nhóm', async (t) => {
  const lean = (value) => ({ lean: async () => value });
  t.mock.method(Group, 'findOne', () => lean(GROUP));
  t.mock.method(Config, 'findOne', () => lean(null));
  t.mock.method(Transaction, 'find', () => ({ sort: () => lean(TXS) }));
  t.mock.method(MessageLog, 'findOne', () => { throw new Error('không cần'); });
  const app = express();
  app.use('/', require('../routes/reportRoutes'));
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const url = new URL(buildProfitUrl(CHAT, 26500));
  const get = async (extra = '') => { const r = await fetch(`http://127.0.0.1:${server.address().port}${url.pathname}${url.search}${extra}`); return { r, text: await r.text() }; };

  const { r, text } = await get();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(text, /Nhóm &lt;A&gt;/);
  assert.doesNotMatch(text, /Nhóm <A>/);
  assert.equal(text.match(/<tr id="p/g).length, 2);
  assert.match(text, /20\/12\/2026/);
  assert.equal((await get('&from=2026-12-21&to=2026-12-21')).text.match(/<tr id="p/g).length, 1);
  assert.match((await get('&from=2026-12-24')).text, /Không có giao dịch trong khoảng/);
  assert.match((await get('&from=abc')).text, /Ngày không hợp lệ/);

  const bad = await fetch(`http://127.0.0.1:${server.address().port}/loi/-1002${url.search}`);
  assert.equal(bad.status, 403);
  assert.doesNotMatch(await bad.text(), /39,000,000/);
});

test('/loi gửi kèm nút mở bảng', async (t) => {
  t.mock.method(require('./permissions'), 'isUserOperator', async () => true);
  t.mock.method(Group, 'findOne', async () => GROUP);
  t.mock.method(Transaction, 'countDocuments', async () => 1);
  delete require.cache[require.resolve('../controllers/profitCommands')];
  const { handleProfitCommand } = require('../controllers/profitCommands');
  const sent = [];
  await handleProfitCommand({ sendMessage: async (...a) => sent.push(a) }, { chat: { id: Number(CHAT) }, from: { id: 1 }, text: '/loi 26500' });
  const button = sent[0][2].reply_markup.inline_keyboard[0][0];
  assert.match(button.text, /bảng lời/);
  const link = new URL(button.url);
  assert.equal(link.searchParams.get('price'), '26500');
  assert.equal(checkProfitLink(CHAT, link.searchParams.get('exp'), link.searchParams.get('sig')), 'ok');
  // Dòng đang mở trong bảng ra đúng lời của tin nhắn
  const [row] = buildProfitSessions(TXS, GROUP);
  const profit = calculateProfit(row, 26500, { perDepositFeeTotalUsdt: row.feeUsdt }).profit;
  assert.match(sent[0][1], new RegExp(`Lỗ tổng</b>: <b>${(Math.round(profit * 100) / 100).toFixed(2).replace('.', '\\.')}`));
});

test('/loi <ID nhóm>: gửi luôn nút mở bảng, không cần giá', async (t) => {
  const asked = [];
  let allowed = true;
  t.mock.method(require('./permissions'), 'isUserOperator', async (...a) => { asked.push(a); return allowed; });
  // Phiên trống vẫn mở được bảng để xem phiên cũ
  t.mock.method(Group, 'findOne', async ({ chatId }) => (chatId === '-1009' ? null : { chatId }));
  delete require.cache[require.resolve('../controllers/profitCommands')];
  const { handleProfitCommand } = require('../controllers/profitCommands');
  const run = async (text, chat = 5) => {
    const sent = [];
    await handleProfitCommand({ sendMessage: async (...a) => sent.push(a) }, { chat: { id: chat }, from: { id: 5 }, text });
    assert.equal(sent.length, 1);
    return { text: sent[0][1], url: sent[0][2]?.reply_markup?.inline_keyboard[0][0].url };
  };
  for (const id of ['-1001234567890', '1234567890']) {
    const link = new URL((await run(`/loi ${id}`)).url);
    assert.equal(decodeURIComponent(link.pathname), '/loi/-1001234567890');
    assert.equal(checkProfitLink('-1001234567890', link.searchParams.get('exp'), link.searchParams.get('sig')), 'ok');
    assert.deepEqual(asked.at(-1), ['5', '-1001234567890']);
  }
  assert.match((await run('/loi -1009')).text, /Không có dữ liệu/);
  assert.match((await run('/loi 26500')).text, /Chat riêng cần ghi ID nhóm/);
  assert.match((await run('/loi abc', -1001)).text, /Giá USDT không hợp lệ/);
  allowed = false;
  const denied = await run('/loi -1001234567890');
  assert.match(denied.text, /Chỉ operator/);
  assert.equal(denied.url, undefined);
});

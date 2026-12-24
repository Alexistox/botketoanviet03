/** Báo cáo gọn khi chưa có thanh toán. Chạy: node --test utils/reportCompact.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatTelegramMessage } = require('./formatter');

const entry = (id, details) => ({ id, details, messageId: '9', chatLink: 'https://t.me/c/1/9', timestamp: new Date(), senderName: 'Kei' });
const none = { entries: [], totalCount: 0 };
const paid = { entries: [entry(1, '`16:20` *100* USDT Kei')], totalCount: 1 };
const deposits = { entries: [entry(199, '`16:14` -*30,000* = 1.15 Kei')], totalCount: 199 };
const d2 = {
  depositData: deposits, paymentData: none, currencyUnit: 'USDT',
  rate: '0%', exchangeRate: '1', wrate: '0%', wexchangeRate: '26150',
  totalAmount: '0', totalUSDTPlus: '0', totalVNDMinus: '13,538,280', totalUSDTMinus: '517.72',
  totalUSDTGross: '-517.72', paidUSDT: '0', remainingUSDTOwed: '-517.72',
  perDepositFeeAmount: 0.08, perDepositFeeCurrency: 'USDT', perDepositFeeCount: 199, perDepositFeeTotalUsdt: 15.92
};
const onlyD = {
  depositData: deposits, paymentData: none, currencyUnit: 'USDT', rate: '2%', exchangeRate: '26000',
  totalAmount: '26,000,000', totalUSDT: '980', totalUSDTPlus: '980', paidUSDT: '0', remainingUSDT: '980'
};
const HIDDEN = /[Đđ]ã thanh toán|chưa thanh toán|Tiền đã trả|Tiền còn lại/;

test('có d2, chưa thanh toán: chỉ còn số cần thanh toán', () => {
  const text = formatTelegramMessage(d2);
  assert.doesNotMatch(text, HIDDEN);
  assert.match(text, /<b>USDT cần thanh toán<\/b>: -533\.64 USDT\n$/);
  assert.match(text, /0\.08\*199 = 15\.92u/);
  assert.doesNotMatch(text, /\n\n\n/);
});

test('chỉ có d, chưa thanh toán: chỉ còn tiền phải trả', () => {
  const text = formatTelegramMessage(onlyD);
  assert.doesNotMatch(text, HIDDEN);
  assert.match(text, /<b>Tiền phải trả<\/b>: 980/);
});

test('đã thanh toán: hiện đủ như cũ', () => {
  const a = formatTelegramMessage({ ...d2, paymentData: paid, paidUSDT: '100' });
  assert.match(a, /<b>Đã thanh toán<\/b> \(1 Đơn\):/);
  assert.match(a, /USDT đã thanh toán<\/b>: 100 USDT\n<b>USDT chưa thanh toán<\/b>: -633\.64 USDT/);
  const b = formatTelegramMessage({ ...onlyD, paymentData: paid, paidUSDT: '100', remainingUSDT: '880' });
  assert.match(b, /Tiền đã trả<\/b>: 100 USDT\n<b>Tiền còn lại<\/b>: 880/);
});

test('danh sách trống nhưng số đã trả khác 0: vẫn hiện số tiền', () => {
  const text = formatTelegramMessage({ ...d2, paidUSDT: '1,250.5' });
  assert.match(text, /USDT đã thanh toán<\/b>: 1,250\.5/);
  assert.match(text, /USDT chưa thanh toán/);
});

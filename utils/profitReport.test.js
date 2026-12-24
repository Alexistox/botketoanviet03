const test = require('node:test');
const assert = require('node:assert/strict');
const { parseUsdtPrice, calculateProfit, formatProfitMessage } = require('./profitReport');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const deposit = { totalVNDPlus: 100e6, totalVNDMinus: 0, totalUSDTPlus: 3920, totalUSDTMinus: 0 };
const fee10 = { perDepositFeeAmount: 1, perDepositFeeCurrency: 'USDT', perDepositFeeCount: 10, perDepositFeeTotalUsdt: 10 };

test('phí chỉ tính một lần', () => {
  const r = calculateProfit(deposit, 25000, fee10);
  near(r.profitBeforeFee, 80);
  near(r.profit, 90);
  near(r.payable, 3910);
  near(r.profitVnd, 2250000);
  near(r.marginPercent, 2.25);
  near(calculateProfit(deposit, r.breakEvenPrice, fee10).profit, 0);
  const text = formatProfitMessage(r, { fee: fee10 });
  assert.match(text, /Tổng phí mỗi đơn: 1\*10 = 10 USDT/);
  assert.match(text, /Lời tổng<\/b>: <b>90 USDT/);
  assert.match(text, /Giá hòa vốn: 25,575\.45/);
});

test('không bật phí thì không có dòng phí', () => {
  const r = calculateProfit(deposit, 25000);
  near(r.profit, 80);
  assert.doesNotMatch(formatProfitMessage(r), /Tổng phí/);
});

test('có cả nạp và rút', () => {
  const r = calculateProfit({ ...deposit, totalVNDMinus: 25e6, totalUSDTMinus: 1020 }, 25000);
  near(r.profit, 100);
});

test('rút nhiều hơn nạp: giữ dấu âm, vẫn ra lời', () => {
  const r = calculateProfit({ totalVNDPlus: 0, totalVNDMinus: 2.5e6, totalUSDTPlus: 0, totalUSDTMinus: 102 }, 25000);
  near(r.profit, 2);
  assert.equal(r.marginPercent, null);
  assert.equal(r.breakEvenPrice, null);
});

test('giá cao thì lỗ', () => {
  const r = calculateProfit(deposit, 27000);
  assert.ok(r.profit < 0);
  assert.match(formatProfitMessage(r), /Lỗ tổng<\/b>: <b>-216\.30 USDT/);
});

test('/bivnd: quy đổi, và khi thiếu /d2', () => {
  const vnd = { perDepositFeeAmount: 50000, perDepositFeeCurrency: 'VND', perDepositFeeCount: 5, perDepositFeeTotalUsdt: 10 };
  assert.match(formatProfitMessage(calculateProfit(deposit, 25000, vnd), { fee: vnd }), /50,000\*5 = 250,000 VND = 10 USDT/);
  const blocked = { ...vnd, perDepositFeeBlocked: true, perDepositFeeTotalUsdt: 0 };
  const r = calculateProfit(deposit, 25000, blocked);
  near(r.profit, 80);
  assert.match(formatProfitMessage(r, { fee: blocked }), /cần \/d2 trước/);
});

test('đọc giá', () => {
  for (const s of ['26500', '26,500', '26.500', '26.5k']) assert.equal(parseUsdtPrice(s), 26500, s);
  assert.equal(parseUsdtPrice('26500.5'), 26500.5);
  assert.ok(Number.isNaN(parseUsdtPrice('abc')));
});

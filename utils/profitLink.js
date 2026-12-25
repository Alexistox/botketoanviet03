/** Link bảng lời: ký riêng, không dùng chung token với /report nên người có link /report không xem được lời. */
const crypto = require('crypto');
const { getReportBaseUrl } = require('./serverUrl');

const TTL_MS = 24 * 60 * 60 * 1000;

function sign(chatId, exp) {
  const secret = process.env.TELEGRAM_BOT_TOKEN;
  if (!secret) throw new Error('Thiếu TELEGRAM_BOT_TOKEN để ký link bảng lời');
  return crypto.createHmac('sha256', secret).update(`loi|${chatId}|${exp}`).digest('hex');
}

function buildProfitUrl(chatId, price, now = Date.now()) {
  const exp = now + TTL_MS;
  const query = new URLSearchParams({ price: String(price), exp: String(exp), sig: sign(chatId, exp) });
  return `${getReportBaseUrl()}/loi/${encodeURIComponent(chatId)}?${query}`;
}

/** @returns {'ok'|'expired'|'invalid'} */
function checkProfitLink(chatId, exp, sig, now = Date.now()) {
  if (typeof exp !== 'string' || typeof sig !== 'string' || !/^\d{1,16}$/.test(exp)) return 'invalid';
  const expected = Buffer.from(sign(chatId, exp));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return 'invalid';
  return Number(exp) > now ? 'ok' : 'expired';
}

module.exports = { buildProfitUrl, checkProfitLink };

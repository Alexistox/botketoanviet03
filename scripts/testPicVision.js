const assert = require('assert');

delete process.env.OPENROUTER_API_KEY;
const { extractAmountFromBill, extractBankInfoFromImage } = require('../utils/openai');

Promise.all([
  extractAmountFromBill(Buffer.from('not-an-image')),
  extractBankInfoFromImage(Buffer.from('not-an-image'))
]).then(([bill, bank]) => {
  assert.strictEqual(bill, null);
  assert.strictEqual(bank, null);
  console.log('pic and /c vision missing key ok');
}).catch((error) => {
  console.error(error);
  process.exit(1);
});

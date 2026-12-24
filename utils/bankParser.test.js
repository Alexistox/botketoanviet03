const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBankTransferMessage } = require('./bankParser');

const notice = (amount) => `Có giao dịch mới!
- Tiền vào: ${amount} đ
- Tài khoản: 12345678 tại ACB
- Lúc: 24/12/2026 12:46:23
- mã tham chiếu: 0001
- Nội dung CK: NGUYEN VAN A chuyen FT00000000000001 GD 241226-12:46:23`;

const cases = {
  '+1.000.000': 1000000,
  '+500.000': 500000,
  '-50.000': 50000,
  '+12.345.678': 12345678,
  '+1,000,000': 1000000,
  '+500,000': 500000,
  '+15000': 15000,
  '+1.5tr': 1500000
};

for (const [text, expected] of Object.entries(cases)) {
  test(`${text} đ`, () => assert.equal(parseBankTransferMessage(notice(text)).amount, expected));
}

test('không có số tiền', () => assert.equal(parseBankTransferMessage('Xin chào'), null));

/** Năm mẫu tin của bot "Tiền về" (Bot-thongbao-sodu/src/template.js). */
const bankNotices = (type, amount, balance) => {
  const isIn = type === 'in';
  const s = isIn ? '+' : '-';
  const line = (text) => (balance ? `${text}\n` : '');
  const ck = 'NGUYEN VAN A chuyen FT00000000000001 GD 0000ABC1d234E5FG 241226-12:46:23';
  return {
    'Mẫu 1': `Có giao dịch mới!\n- Tiền ${isIn ? 'vào' : 'ra'}: ${s}${amount} đ\n- Tài khoản: 12345678 tại ACB\n- Tên: NGUYEN VAN A\n- Lúc: 24/12/2026 12:46:23\n${line(`- Số dư: ${balance} đ`)}- mã tham chiếu: 0001\n- Nội dung CK: ${ck}`,
    'Mẫu 2': `--------- ID: 1234567 ---------\n✳️ Tiền vào: ${isIn ? amount : 0} đ\n➖ Tiền ra: ${isIn ? 0 : amount} đ\n${line(`⛳ Số dư: ${balance} đ`)}🏦 Tài khoản: 12345678 ACB\n👤 Tên: NGUYEN VAN A\nℹ️ Nội dung: ${ck}\n⚓ mã tham chiếu: 0001\n⏰ Lúc: 24/12/2026 12:46:23`,
    'Mẫu 3': `${s}${amount} đ · ACB NGUYEN VAN A\n${ck}\n${line(`Số dư: ${balance} đ`)}`.trim(),
    '中文': `有新交易!\n- ${isIn ? '收入' : '支出'}: ${s}${amount} VND\n- 账号: 12345678 (ACB)\n- 户名: NGUYEN VAN A\n- 时间: 24/12/2026 12:46:23\n${line(`- 余额: ${balance} VND`)}- 参考号: 0001\n- 转账内容: ${ck}`,
    'Việt + 中文': `Có giao dịch mới! / 有新交易!\n- Tiền ${isIn ? 'vào' : 'ra'} / ${isIn ? '收入' : '支出'}: ${s}${amount} đ\n- Tài khoản / 账号: 12345678 (ACB)\n- Tên / 户名: NGUYEN VAN A\n- Lúc / 时间: 24/12/2026 12:46:23\n${line(`- Số dư / 余额: ${balance} đ`)}- Mã tham chiếu / 参考号: 0001\n- Nội dung CK / 转账内容: ${ck}`
  };
};

const AMOUNTS = [['1.000.000', 1000000], ['500.000', 500000], ['5.000', 5000], ['1,000,000', 1000000], ['500,000', 500000]];
const BALANCES = ['', '25.000.000', '1.200', '25,000,000'];

for (const type of ['in', 'out']) {
  for (const [text, expected] of AMOUNTS) {
    for (const balance of BALANCES) {
      for (const [name, body] of Object.entries(bankNotices(type, text, balance))) {
        test(`${name} ${type} ${text}, số dư ${balance || 'không có'}`, () => {
          const result = parseBankTransferMessage(body);
          assert.equal(result && result.amount, expected);
        });
      }
    }
  }
}

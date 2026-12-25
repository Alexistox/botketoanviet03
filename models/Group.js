const mongoose = require('mongoose');

const GroupSchema = new mongoose.Schema({
  chatId: {
    type: String,
    required: true,
    unique: true
  },
  totalVND: {
    type: Number,
    default: 0
  },
  totalVNDPlus: {
    type: Number,
    default: 0
  },
  totalVNDMinus: {
    type: Number,
    default: 0
  },
  totalUSDT: {
    type: Number,
    default: 0
  },
  usdtPaid: {
    type: Number,
    default: 0
  },
  remainingUSDT: {
    type: Number,
    default: 0
  },
  rate: {
    type: Number,
    default: 0
  },
  exchangeRate: {
    type: Number,
    default: 0
  },
  wrate: {
    type: Number,
    default: 0
  },
  wexchangeRate: {
    type: Number,
    default: 0
  },
  totalUSDTPlus: {
    type: Number,
    default: 0
  },
  totalUSDTMinus: {
    type: Number,
    default: 0
  },
  currency: {
    type: String,
    default: 'USDT'
  },
  numberFormat: {
    type: String,
    enum: ['default', 'comma'],
    default: 'comma'
  },
  lastClearDate: {
    type: Date, 
    default: Date.now
  },
  // ID nhập/xuất tiếp theo sau /nid. null = đếm từ 1 như cũ. Không áp dụng cho ! của %.
  nextDepositId: {
    type: Number,
    default: null
  },
  // message_id báo cáo đang mở. Giữ lại trước lệnh cùng loại khi vừa đủ trang.
  liveReportMessageIds: {
    type: [Number],
    default: []
  },
  liveReportKept: {
    type: Boolean,
    default: false
  },
  // deposit = bảng +/-, payment = bảng %
  liveReportKind: {
    type: String,
    default: null
  },
  operators: {
    type: [{
      userId: String,
      username: String,
      grantedByUserId: { type: String, default: '' },
      dateAdded: {
        type: Date,
        default: Date.now
      }
    }],
    default: []
  },
  qrEnabled: {
    type: Boolean,
    default: false
  },
  reportToken: {
    type: String,
    default: null
  },
  reportTokenExpiry: {
    type: Date,
    default: null
  },
  // /auto: tự ghi sổ từ tin của bot "Tiền về". Mặc định tắt.
  autoNoticeIn: {
    type: Boolean,
    default: false
  },
  autoNoticeOut: {
    type: Boolean,
    default: false
  },
  // /auto test on: tin thử cũng được ghi vào sổ
  autoNoticeTest: {
    type: Boolean,
    default: false
  },
  // Người bật /auto: chỉ tự ghi khi gói của người này còn hạn
  autoNoticeBy: {
    type: String,
    default: null
  },
  perDepositFeeAmount: {
    type: Number,
    default: null
  },
  perDepositFeeCurrency: {
    type: String,
    enum: ['USDT', 'VND', null],
    default: null
  },
  // Giá USDT đã gõ trong /loi <giá>; bảng lời lấy lại theo phiên và theo ngày
  profitPrices: {
    type: [{ _id: false, price: Number, at: Date, by: { type: String, default: '' } }],
    default: undefined
  }
}, { timestamps: true });

module.exports = mongoose.model('Group', GroupSchema); 
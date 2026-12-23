const axios = require('axios');
const { parseExtractedMoneyText } = require('./formatter');
const { Readable } = require('stream');

const GOOGLE_AI_KEY = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || '';
const GOOGLE_AI_MODEL = process.env.GOOGLE_AI_MODEL || 'gemini-3.5-flash-lite';
const GOOGLE_AI_BASE = String(
  process.env.GOOGLE_AI_BASE_URL ||
    'https://generativelanguage.googleapis.com/v1beta/openai/'
).replace(/\/$/, '');
const VISION_PROVIDER = String(process.env.VISION_PROVIDER || 'google').toLowerCase();
const PIC_VISION_MODEL = process.env.OPENROUTER_MODEL || 'qwen/qwen3.7-flash';
const PIC_VISION_FALLBACK_MODELS = String(process.env.OPENROUTER_FALLBACK_MODELS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const OPENAI_VISION_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

function picVisionUrl() {
  const base = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
  return `${String(base).replace(/\/$/, '')}/chat/completions`;
}

function openRouterVisionModels() {
  const seen = new Set();
  const models = [];
  for (const m of [PIC_VISION_MODEL, ...PIC_VISION_FALLBACK_MODELS]) {
    const id = String(m || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push(id);
  }
  return models;
}

function stripModelFences(content) {
  return String(content || '')
    .trim()
    .replace(/^```(?:json|text)?/i, '')
    .replace(/```$/, '')
    .trim();
}

function emptyToNull(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || /^(null|none|n\/a|không tìm thấy|khong tim thay|未找到)$/i.test(text)) return null;
  return text;
}

function visionError(label, error) {
  const status = error.response && error.response.status;
  const detail = error.response && error.response.data
    ? JSON.stringify(error.response.data).slice(0, 200)
    : error.message;
  console.error(`Vision ${label}${status ? ` HTTP ${status}` : ''}: ${detail}`);
}

async function visionChatOnce({ url, headers, model, prompt, imageBuffer, maxTokens, label }) {
  const base64Url = `data:image/jpeg;base64,${imageBuffer.toString('base64')}`;
  const response = await axios.post(url, {
    model,
    temperature: 0,
    max_tokens: maxTokens,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: base64Url } }
        ]
      }
    ]
  }, {
    timeout: 30000,
    headers
  });
  const content = response.data?.choices?.[0]?.message?.content;
  if (!content) {
    console.error(`Vision ${label}: invalid response`);
    return null;
  }
  return stripModelFences(content);
}

/** Mặc định Google AI Studio gemini-3.5-flash-lite; openai|openrouter giữ đường cũ. */
async function visionChat(prompt, imageBuffer, maxTokens) {
  const attempts = [];
  const useGoogle =
    GOOGLE_AI_KEY &&
    (VISION_PROVIDER === 'google' ||
      (VISION_PROVIDER !== 'openai' && VISION_PROVIDER !== 'openrouter'));
  if (useGoogle) {
    attempts.push({
      label: `google/${GOOGLE_AI_MODEL}`,
      url: `${GOOGLE_AI_BASE}/chat/completions`,
      model: GOOGLE_AI_MODEL,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GOOGLE_AI_KEY}`,
      },
    });
  } else {
    if (process.env.OPENROUTER_API_KEY) {
      for (const model of openRouterVisionModels()) {
        attempts.push({
          label: `openrouter/${model}`,
          url: picVisionUrl(),
          model,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://github.com/Alexistox/botketoanviet03',
            'X-Title': 'botketoanviet03',
          },
        });
      }
    }
    if (process.env.OPENAI_API_KEY) {
      attempts.push({
        label: `openai/${OPENAI_VISION_MODEL}`,
        url: 'https://api.openai.com/v1/chat/completions',
        model: OPENAI_VISION_MODEL,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
      });
    }
  }
  if (!attempts.length) {
    console.error('Vision: thiếu GOOGLE_AI_API_KEY (xem google-ai.env.sample)');
    return null;
  }

  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    try {
      const content = await visionChatOnce({
        ...a,
        prompt,
        imageBuffer,
        maxTokens,
      });
      if (content) return content;
    } catch (error) {
      visionError(a.label, error);
    }
    const next = attempts[i + 1];
    if (next) console.warn(`Vision: ${a.label} lỗi → thử ${next.label}`);
  }
  return null;
}

/**
 * Trích xuất thông tin ngân hàng từ ảnh lệnh /c, qua OpenRouter Gemini Flash.
 * @param {Buffer} imageBuffer - Buffer chứa dữ liệu ảnh
 * @returns {Object|null} - Thông tin ngân hàng trích xuất được hoặc null nếu thất bại
 */
const extractBankInfoFromImage = async (imageBuffer) => {
  try {
    const prompt = `Nếu ảnh không có tài khoản ngân hàng, QR nhận tiền, hoặc biên lai chuyển khoản, chỉ trả JSON với mọi trường null. Không đoán, không bịa tên ngân hàng hay số tài khoản.

Trích xuất thông tin tài khoản nhìn thấy trên ảnh. Trả về đúng một JSON, không markdown:
{"bankName":null,"bankNameEnglish":null,"accountNumber":null,"accountName":null}

bankName là tên ngân hàng đúng chữ trên ảnh. bankNameEnglish là tên tiếng Anh nếu có trên ảnh, không thì null. accountNumber chỉ gồm chữ số. accountName là tên chủ tài khoản.`;

    const content = await visionChat(prompt, imageBuffer, 300);
    if (!content) return null;

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    const bankInfo = {
      bankName: emptyToNull(parsed.bankName),
      bankNameEnglish: emptyToNull(parsed.bankNameEnglish),
      accountNumber: emptyToNull(parsed.accountNumber)
        ? String(parsed.accountNumber).replace(/\s+/g, '')
        : null,
      accountName: emptyToNull(parsed.accountName)
    };
    if (!bankInfo.bankName && !bankInfo.bankNameEnglish && !bankInfo.accountNumber && !bankInfo.accountName) {
      return null;
    }
    return bankInfo;
  } catch (error) {
    console.error('Error parsing bank vision:', error.message);
    return null;
  }
};

/**
 * Trích xuất số tiền từ ảnh bill khi /pic on, qua OpenRouter Gemini Flash.
 * @param {Buffer} imageBuffer - Buffer chứa dữ liệu ảnh
 * @returns {Object|null} - Thông tin số tiền trích xuất được hoặc null nếu thất bại
 */
const extractAmountFromBill = async (imageBuffer) => {
  try {
    const prompt = `Nếu ảnh không phải biên lai hoặc thông báo biến động số dư, hoặc không nhìn thấy số tiền giao dịch, amount = null. Không đoán.

Phân tích ảnh hóa đơn/bill/biên lai và trích xuất SỐ TIỀN GIAO DỊCH, đủ chữ số.
Số tiền là số in đậm cạnh "đ" / "VND", thường ngay dưới "Thành công".
KHÔNG lấy số tài khoản, mã giao dịch, mã tra soát, ngày, giờ.

Dấu nghìn phải được gộp:
- "20 000 đ" hoặc "20.000 đ" (VPBank, khoảng trắng hoặc dấu chấm) → 20000, KHÔNG phải 20
- 1.234.567 → 1234567
- 10,000,000 → 10000000

Trả về JSON:
- amount: chỉ chữ số, ví dụ 20000
- currency: VND, USD, ...
- formattedAmount: số nhìn thấy trên ảnh
- confidence: high/medium/low
Nếu không thấy số tiền giao dịch, amount = null.`;
    
    const content = await visionChat(`${prompt}\nChỉ trả JSON, không markdown.`, imageBuffer, 300);
    if (!content) return null;
    
    try {
      // Tìm đoạn JSON trong phản hồi
      const jsonMatch = content.match(/\{[\s\S]*?\}/);
      if (jsonMatch) {
        const jsonStr = jsonMatch[0];
        const billInfo = JSON.parse(jsonStr);
        if (billInfo && billInfo.amount != null && billInfo.amount !== '') {
          const amount = parseExtractedMoneyText(String(billInfo.amount));
          if (amount != null && !Number.isNaN(amount)) billInfo.amount = amount;
        }
        return billInfo;
      } else {
        // Nếu không tìm thấy JSON, tạo đối tượng và trích xuất thông tin bằng cách phân tích văn bản
        const billInfo = {
          amount: null,
          currency: null,
          formattedAmount: null,
          confidence: 'low'
        };
        
        // Tìm số tiền trong phản hồi
        const amountPatterns = [
          /(?:số tiền|amount|total|tổng)[:\s]+([0-9,.\s]+)/gi,
          /([0-9,.\s]+)\s*(?:VND|đ|USD|\$)/gi,
          /([0-9,.\s]{3,})/g
        ];
        
        for (const pattern of amountPatterns) {
          const match = content.match(pattern);
          if (match) {
            const extractedAmount = match[1] || match[0];
            const amount = parseExtractedMoneyText(extractedAmount);
            if (amount != null && !Number.isNaN(amount)) {
              billInfo.amount = amount;
              billInfo.formattedAmount = extractedAmount;
              billInfo.currency = 'VND';
              billInfo.confidence = 'medium';
              break;
            }
          }
        }
        
        return billInfo;
      }
    } catch (error) {
      console.error('Error parsing OpenAI response:', error.message);
      return null;
    }
  } catch (error) {
    console.error('Error parsing bill vision:', error.message);
    return null;
  }
};

const parseModelJson = (content) => {
  if (!content) return null;
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : content;
  const arrayMatch = source.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    try {
      return JSON.parse(arrayMatch[0]);
    } catch (error) {
      console.error('Error parsing bdsd image JSON:', error.message);
    }
  }
  const objectMatch = source.match(/\{[\s\S]*\}/);
  if (objectMatch) {
    try {
      return JSON.parse(objectMatch[0]);
    } catch (error) {
      console.error('Error parsing bdsd image JSON:', error.message);
    }
  }
  return null;
};

/**
 * Đọc ảnh chụp nhiều thông báo biến động số dư.
 * @param {Buffer} imageBuffer
 * @returns {Promise<Array|null>} Mảng giao dịch thô, hoặc null nếu gọi API thất bại
 */
const extractBdsdFromImage = async (imageBuffer) => {
  try {
    const prompt = `Đây là ảnh chụp danh sách thông báo biến động số dư ngân hàng (có thể nhiều thẻ).
Trích từng giao dịch nhìn thấy đủ số tiền và nội dung chuyển khoản.
Bỏ thẻ bị cắt, thiếu số tiền hoặc thiếu nội dung.
Trả về JSON array, mỗi phần tử:
- direction: "in" nếu cộng tiền (+), "out" nếu trừ tiền (-)
- amount: số tiền VND dạng số nguyên, không dấu phẩy
- accountNumber: số tài khoản trên thông báo (TK ... (VND))
- accountName: tên chủ tài khoản đó nếu đọc được, không thì null
- content: nội dung sau "GD:", một dòng, giữ nguyên chữ
- recipientName: tên người nhận nếu nội dung có dạng "cho TK <stk>_<tên>", không thì null
- recipientAccount: số tài khoản người nhận trong mẫu đó, không thì null
- datetime: "DD/MM/YYYY HH:mm:ss". Nếu ảnh chỉ có giờ và phút thì giây là 00. Nếu nội dung đã có mốc DDMMYY-HH:mm:ss thì dùng mốc đó.
Chỉ trả JSON array, không thêm giải thích.`;

    const content = await visionChat(prompt, imageBuffer, 2000);
    const parsed = parseModelJson(content);
    if (!parsed) return null;
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.transactions)) return parsed.transactions;
    if (Array.isArray(parsed.items)) return parsed.items;
    return null;
  } catch (error) {
    console.error('Error parsing bdsd vision:', error.message);
    return null;
  }
};

module.exports = {
  extractBankInfoFromImage,
  extractAmountFromBill,
  extractBdsdFromImage
}; 
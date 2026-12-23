const BroadcastGroupSet = require('../models/BroadcastGroupSet');
const BroadcastSavedMessage = require('../models/BroadcastSavedMessage');
const BroadcastSchedule = require('../models/BroadcastSchedule');
const { splitTelegramText } = require('../utils/telegramChunks');
const {
  normalizeMessageIds,
  rememberMediaGroup,
  resolveAlbumMessageIds,
  copyBroadcastMessages
} = require('../utils/broadcastAlbum');

const ALBUM_INCOMPLETE =
  'Album chưa đủ ảnh. Hãy gửi lại cả album trong nhóm để bot thấy mọi ảnh, rồi dùng /cs hoặc /send.';

const SCHEDULE_TZ = 'Asia/Phnom_Penh';

function commandSource(msg) {
  return (msg.text || msg.caption || '').trim();
}

function firstCommandToken(source) {
  const first = source.split(/\s+/).filter(Boolean)[0] || '';
  return first.split('@')[0];
}

function argsAfterCommand(source) {
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return '';
  return parts.slice(1).join(' ').trim();
}

function isCmCommandSource(source) {
  return firstCommandToken(source) === '/cm';
}

function isNumericChatId(s) {
  return /^-?\d+$/.test(String(s).trim());
}

const G_USAGE =
  'Cách dùng: /g <mã>\nHoặc: /g <mã> <ID nhóm> [thêm ID nhóm...]\nID nhóm cách nhau bằng khoảng trắng hoặc dấu phẩy.';

/**
 * /g <tag>
 * /g <tag> <id>
 * /g <tag> <id1> <id2> ...
 * /g <tag> <id1>,<id2>,...
 * @returns {{ ok: true, tag: string, chatIds: string[] } | { ok: false, error: 'missing_tag' | 'invalid_ids', tag?: string, invalid?: string[] }}
 */
function parseBroadcastGCommand(source) {
  const parts = String(source || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length < 2) {
    return { ok: false, error: 'missing_tag' };
  }
  const tag = parts[1].toLowerCase();
  if (!tag) {
    return { ok: false, error: 'missing_tag' };
  }
  const tokens = [];
  for (const part of parts.slice(2)) {
    for (const piece of String(part).split(',')) {
      const token = piece.trim();
      if (token) tokens.push(token);
    }
  }
  if (!tokens.length) {
    return { ok: true, tag, chatIds: [] };
  }
  const invalid = tokens.filter((token) => !isNumericChatId(token));
  if (invalid.length) {
    return { ok: false, error: 'invalid_ids', tag, invalid };
  }
  return { ok: true, tag, chatIds: [...new Set(tokens)] };
}

async function removeEmptyGroupSets() {
  await BroadcastGroupSet.deleteMany({ chatIds: { $size: 0 } });
}

/**
 * @param {import('node-telegram-bot-api').TelegramBot} bot
 * @param {string[]} chatIdStrings
 * @returns {Promise<Record<string, string>>}
 */
async function buildChatTitleMap(bot, chatIdStrings) {
  const unique = [...new Set(chatIdStrings.map(String))];
  const map = {};
  await Promise.all(
    unique.map(async (id) => {
      try {
        const chat = await bot.getChat(id);
        const name =
          chat.title ||
          [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
          (chat.username ? `@${chat.username}` : null) ||
          '?';
        map[id] = name;
      } catch {
        map[id] = 'Không lấy được tên';
      }
    })
  );
  return map;
}

const TELEGRAM_CHUNK = 4000;

async function sendTelegramChunks(bot, chatId, text) {
  const chunks = splitTelegramText(text, TELEGRAM_CHUNK);
  const total = chunks.length;
  for (let i = 0; i < total; i += 1) {
    const body = total > 1 ? `(${i + 1}/${total})\n${chunks[i]}` : chunks[i];
    await bot.sendMessage(chatId, body);
  }
}

/**
 * /cm — reply tin cần lưu, hoặc media kèm caption /cm <mã>
 */
const handleBroadcastCm = async (bot, msg) => {
  const source = commandSource(msg);
  const codeRaw = argsAfterCommand(source);
  if (!codeRaw) {
    await bot.sendMessage(
      msg.chat.id,
      'Thiếu mã tin. Cách dùng: /cm <mã> (reply tin cần lưu, hoặc gửi media kèm chú thích /cm <mã>).'
    );
    return;
  }
  const code = codeRaw.toLowerCase();

  let sourceMessage;

  if (msg.reply_to_message) {
    sourceMessage = msg.reply_to_message;
  } else {
    const hasMedia = !!(
      msg.photo ||
      msg.video ||
      msg.animation ||
      msg.document ||
      msg.audio ||
      msg.voice ||
      msg.video_note ||
      msg.sticker
    );
    const cap = msg.caption || '';
    if (hasMedia && isCmCommandSource(cap)) {
      sourceMessage = msg;
    } else {
      await bot.sendMessage(
        msg.chat.id,
        'Hãy reply tin cần lưu, hoặc gửi media kèm chú thích /cm <mã>.'
      );
      return;
    }
  }

  const album = await resolveAlbumMessageIds(sourceMessage);
  if (!album.ok) {
    await bot.sendMessage(msg.chat.id, ALBUM_INCOMPLETE);
    return;
  }
  const messageIds = album.messageIds;
  const fromChatId = sourceMessage.chat.id.toString();
  const messageId = messageIds[0];

  await BroadcastSavedMessage.findOneAndUpdate(
    { code },
    { fromChatId, messageId, messageIds },
    { upsert: true, new: true }
  );
  const albumNote = messageIds.length > 1 ? ` (album ${messageIds.length} ảnh, kèm chú thích)` : '';
  await bot.sendMessage(msg.chat.id, `Đã lưu tin "${code}"${albumNote}.`);
};

/**
 * /g <tag> — thêm nhóm hiện tại vào tập
 * /g <tag> <id> [id...] — thêm một hoặc nhiều id nhóm vào tập
 */
const handleBroadcastG = async (bot, msg) => {
  const source = commandSource(msg);
  const parsed = parseBroadcastGCommand(source);
  if (!parsed.ok) {
    if (parsed.error === 'invalid_ids') {
      await bot.sendMessage(
        msg.chat.id,
        `ID nhóm không hợp lệ: ${parsed.invalid.join(', ')}.\n${G_USAGE}`
      );
      return;
    }
    await bot.sendMessage(msg.chat.id, `Thiếu mã tập nhóm. ${G_USAGE}`);
    return;
  }

  const { tag, chatIds } = parsed;
  let idsToAdd = chatIds;
  if (!idsToAdd.length) {
    if (msg.chat.type === 'private') {
      await bot.sendMessage(
        msg.chat.id,
        `Chat riêng cần ghi ID nhóm. ${G_USAGE}`
      );
      return;
    }
    idsToAdd = [msg.chat.id.toString()];
  }

  await BroadcastGroupSet.findOneAndUpdate(
    { tag },
    { $setOnInsert: { tag }, $addToSet: { chatIds: { $each: idsToAdd } } },
    { upsert: true, new: true }
  );

  if (!chatIds.length) {
    await bot.sendMessage(msg.chat.id, `Đã thêm nhóm này vào tập "${tag}".`);
    return;
  }
  if (idsToAdd.length === 1) {
    await bot.sendMessage(msg.chat.id, `Đã thêm nhóm ${idsToAdd[0]} vào tập "${tag}".`);
    return;
  }
  await bot.sendMessage(
    msg.chat.id,
    `Đã thêm ${idsToAdd.length} nhóm vào tập "${tag}":\n${idsToAdd.join('\n')}`
  );
};

/**
 * /glist
 */
const handleBroadcastGlist = async (bot, msg) => {
  const sets = await BroadcastGroupSet.find().sort({ tag: 1 }).lean();
  if (!sets.length) {
    await bot.sendMessage(msg.chat.id, 'Chưa có tập nhóm. Dùng /g <mã> hoặc /g <mã> <ID nhóm> để thêm.');
    return;
  }
  const allIds = sets.flatMap((s) => s.chatIds);
  const titleMap = await buildChatTitleMap(bot, allIds);

  const lines = sets.map((s) => {
    const rows = s.chatIds.map((id) => {
      const idStr = String(id);
      const title = titleMap[idStr] ?? 'Không lấy được tên';
      return `  ${idStr} — ${title}`;
    });
    return [`• ${s.tag}: ${s.chatIds.length} nhóm`, ...rows].join('\n');
  });
  const text = lines.join('\n\n');
  await sendTelegramChunks(bot, msg.chat.id, text);
};

/**
 * /cmlist
 */
const handleBroadcastCmlist = async (bot, msg) => {
  const list = await BroadcastSavedMessage.find().sort({ code: 1 }).lean();
  if (!list.length) {
    await bot.sendMessage(msg.chat.id, 'Chưa có tin đã lưu. Dùng /cm <mã> (reply hoặc caption media).');
    return;
  }
  const lines = list.map((row) => {
    const t = row.updatedAt || row.createdAt;
    const time = t ? new Date(t).toISOString() : '';
    return `• ${row.code}: chat ${row.fromChatId}, msg ${row.messageId}${time ? ` (${time})` : ''}`;
  });
  await sendTelegramChunks(bot, msg.chat.id, lines.join('\n'));

  // Gửi đầy đủ nội dung từng tin đã lưu để xem trực tiếp.
  for (const row of list) {
    await bot.sendMessage(msg.chat.id, `Mã "${row.code}" — nội dung:`);
    try {
      await copyBroadcastMessages(
        bot,
        msg.chat.id,
        row.fromChatId,
        normalizeMessageIds(row.messageIds, row.messageId)
      );
    } catch (e) {
      await bot.sendMessage(
        msg.chat.id,
        `无法加载Mã "${row.code}" (${row.fromChatId}/${row.messageId}）：${e.message || e}`
      );
    }
  }
};

/**
 * Ưu tiên tập /g theo tag; không có thì coi là id nhóm (số).
 */
async function resolveBroadcastTargets(target) {
  const tag = target.toLowerCase();
  const set = await BroadcastGroupSet.findOne({ tag });
  if (set) {
    if (!set.chatIds.length) {
      return {
        ok: false,
        message: `Tập "${tag}" chưa có nhóm. Trong mỗi nhóm đích dùng /g ${tag}, hoặc dùng /g ${tag} <ID nhóm>.`
      };
    }
    return { ok: true, targets: [...set.chatIds] };
  }
  if (isNumericChatId(target)) {
    return { ok: true, targets: [target.trim()] };
  }
  return {
    ok: false,
    message: `Không tìm thấy tập "${tag}". Dùng /g ${tag} hoặc /g ${tag} <ID nhóm>, hoặc nhập đúng chat ID Telegram (thường âm, dạng -100...).`
  };
}

/**
 * /send <mã tin đã lưu> <mã nhóm hoặc id>
 * hoặc reply tin nhắn + /send <mã nhóm hoặc id> — gửi đúng tin được reply
 */
const handleBroadcastSend = async (bot, msg) => {
  const source = commandSource(msg);
  const parts = source.split(/\s+/).filter(Boolean);
  const cmd = parts[0].split('@')[0];
  if (cmd !== '/send' || parts.length < 2) {
    await bot.sendMessage(
      msg.chat.id,
      'Cách dùng: /send <mã tin> <mã tập|ID>, hoặc reply tin rồi /send <mã tập|ID>.'
    );
    return;
  }

  let fromChatId;
  let messageIds;

  if (parts.length === 2) {
    if (!msg.reply_to_message) {
      await bot.sendMessage(
        msg.chat.id,
        'Reply tin cần gửi rồi /send <mã tập|ID>; hoặc /send <mã tin> <mã tập|ID>.'
      );
      return;
    }
    const album = await resolveAlbumMessageIds(msg.reply_to_message);
    if (!album.ok) {
      await bot.sendMessage(msg.chat.id, ALBUM_INCOMPLETE);
      return;
    }
    fromChatId = msg.reply_to_message.chat.id.toString();
    messageIds = album.messageIds;
  } else {
    const msgCode = parts[1].toLowerCase();
    const saved = await BroadcastSavedMessage.findOne({ code: msgCode });
    if (!saved) {
      await bot.sendMessage(msg.chat.id, `Không tìm thấy tin "${msgCode}"。`);
      return;
    }
    fromChatId = saved.fromChatId;
    messageIds = normalizeMessageIds(saved.messageIds, saved.messageId);
  }

  const target =
    parts.length === 2 ? parts[1] : parts.slice(2).join(' ').trim();
  const resolved = await resolveBroadcastTargets(target);
  if (!resolved.ok) {
    await bot.sendMessage(msg.chat.id, resolved.message);
    return;
  }
  const targets = resolved.targets;

  let ok = 0;
  const errors = [];
  for (const tid of targets) {
    try {
      await copyBroadcastMessages(bot, tid, fromChatId, messageIds);
      ok += 1;
    } catch (e) {
      errors.push(`${tid}: ${e.message || e}`);
    }
  }

  let report = `Gửi xong: ${ok}/${targets.length} thành công.`;
  if (errors.length) {
    report += `\nLỗi:\n${errors.slice(0, 10).join('\n')}`;
    if (errors.length > 10) report += `\n... và thêm ${errors.length - 10} lỗi`;
  }
  await bot.sendMessage(msg.chat.id, report);
};

/**
 * /dm <mã tin>
 */
const handleBroadcastDm = async (bot, msg) => {
  const source = commandSource(msg);
  const code = argsAfterCommand(source).toLowerCase();
  if (!code) {
    await bot.sendMessage(msg.chat.id, 'Cách dùng: /dm <mã tin>');
    return;
  }
  const res = await BroadcastSavedMessage.deleteOne({ code });
  if (res.deletedCount) {
    await bot.sendMessage(msg.chat.id, `Đã xóa tin "${code}"。`);
  } else {
    await bot.sendMessage(msg.chat.id, `Không có tin "${code}"。`);
  }
};

/**
 * /dg — xóa chat hiện tại khỏi mọi tập
 * /dg <id số> — xóa id đó khỏi mọi tập
 * /dg <tag> — xóa chat hiện tại khỏi tập tag
 */
const handleBroadcastDg = async (bot, msg) => {
  const source = commandSource(msg);
  const arg = argsAfterCommand(source);

  if (!arg) {
    const cid = msg.chat.id.toString();
    const r = await BroadcastGroupSet.updateMany({}, { $pull: { chatIds: cid } });
    await removeEmptyGroupSets();
    await bot.sendMessage(
      msg.chat.id,
      `Đã gỡ nhóm này khỏi mọi tập (khớp ${r.matchedCount}）。`
    );
    return;
  }

  if (isNumericChatId(arg)) {
    const idStr = arg.trim();
    const r = await BroadcastGroupSet.updateMany({}, { $pull: { chatIds: idStr } });
    await removeEmptyGroupSets();
    await bot.sendMessage(
      msg.chat.id,
      `Đã gỡ chat ${idStr} khỏi mọi tập (khớp ${r.matchedCount}）。`
    );
    return;
  }

  const tag = arg.toLowerCase();
  const cid = msg.chat.id.toString();
  const r = await BroadcastGroupSet.updateOne({ tag }, { $pull: { chatIds: cid } });
  await removeEmptyGroupSets();
  if (r.matchedCount) {
    await bot.sendMessage(msg.chat.id, `已将本群从Tập "${tag}" 中移除。`);
  } else {
    await bot.sendMessage(msg.chat.id, `没有Tập "${tag}"。`);
  }
};

function parseHHmm(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mi) || h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

/**
 * Parse khung ngày trong tuần: 1=T2 … 7=CN.
 * Hỗ trợ: 3 | 1-5 | 2,5 | 2.5 | 2:5 | wd/work | we/weekend
 */
function parseDaysOfWeek(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'wd' || s === 'work') return [1, 2, 3, 4, 5];
  if (s === 'we' || s === 'weekend') return [6, 7];
  if (parseHHmm(s)) return null;

  const normalized = s.replace(/[.:]/g, ',');
  const tokens = normalized.split(',').map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return null;

  const days = new Set();
  for (const tok of tokens) {
    const range = tok.match(/^([1-7])-([1-7])$/);
    if (range) {
      let a = Number(range[1]);
      let b = Number(range[2]);
      if (a > b) {
        const t = a;
        a = b;
        b = t;
      }
      for (let d = a; d <= b; d += 1) days.add(d);
      continue;
    }
    if (/^[1-7]$/.test(tok)) {
      days.add(Number(tok));
      continue;
    }
    return null;
  }
  if (!days.size) return null;
  return [...days].sort((a, b) => a - b);
}

/** Hiển thị: [] → hàng ngày; [1,2,3,4,5] → 1-5 */
function formatDaysOfWeekLabel(days) {
  const list = Array.isArray(days) ? [...new Set(days.map(Number))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b) : [];
  if (!list.length) return 'hàng ngày';
  if (list.length === 7) return 'hàng ngày';

  const ranges = [];
  let start = list[0];
  let prev = list[0];
  for (let i = 1; i < list.length; i += 1) {
    if (list[i] === prev + 1) {
      prev = list[i];
      continue;
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = list[i];
    prev = list[i];
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(',');
}

/** Ngày + giờ + weekday theo Asia/Phnom_Penh. weekday: 1=Mon…7=Sun */
function getScheduleNowParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: SCHEDULE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  let hour = parts.hour;
  if (hour === '24') hour = '00';

  const wdShort = new Intl.DateTimeFormat('en-US', {
    timeZone: SCHEDULE_TZ,
    weekday: 'short'
  }).format(date);
  const weekdayMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const weekday = weekdayMap[wdShort] || null;

  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    timeHHmm: `${hour}:${parts.minute}`,
    weekday
  };
}

function describeScheduleSource(row) {
  if (row.msgCode) return `code:${row.msgCode}`;
  if (row.fromChatId != null && row.messageId != null) {
    return `reply ${row.fromChatId}/${row.messageId}`;
  }
  return '?';
}

async function resolveScheduleMessageSource(row) {
  if (row.msgCode) {
    const saved = await BroadcastSavedMessage.findOne({ code: String(row.msgCode).toLowerCase() });
    if (!saved) {
      return { ok: false, message: `Không tìm thấy tin "${row.msgCode}"。` };
    }
    return {
      ok: true,
      fromChatId: saved.fromChatId,
      messageIds: normalizeMessageIds(saved.messageIds, saved.messageId)
    };
  }
  if (row.fromChatId != null && row.messageId != null) {
    return {
      ok: true,
      fromChatId: String(row.fromChatId),
      messageIds: normalizeMessageIds(row.messageIds, row.messageId)
    };
  }
  return { ok: false, message: 'Lịch thiếu nguồn tin.' };
}

/**
 * Chạy một lịch: copyMessage tới mọi target. Cập nhật lastFiredDate khi bắt đầu (tránh trùng).
 * @returns {{ ok: number, total: number, errors: string[] }}
 */
async function fireBroadcastSchedule(bot, schedule) {
  const source = await resolveScheduleMessageSource(schedule);
  if (!source.ok) {
    return { ok: 0, total: 0, errors: [source.message] };
  }
  const resolved = await resolveBroadcastTargets(schedule.target);
  if (!resolved.ok) {
    return { ok: 0, total: 0, errors: [resolved.message] };
  }

  const today = getScheduleNowParts().dateStr;
  await BroadcastSchedule.updateOne(
    { _id: schedule._id },
    { $set: { lastFiredDate: today } }
  );

  let ok = 0;
  const errors = [];
  for (const tid of resolved.targets) {
    try {
      await copyBroadcastMessages(bot, tid, source.fromChatId, source.messageIds);
      ok += 1;
    } catch (e) {
      errors.push(`${tid}: ${e.message || e}`);
    }
  }
  return { ok, total: resolved.targets.length, errors };
}

/**
 * /cs <mã tin> <mã tập|ID> <HH:mm> [days]
 * hoặc reply + /cs <mã tập|ID> <HH:mm> [days]
 * days: 1-5 | 3 | 2,5 | 2.5 | 2:5 | wd | we  (1=T2…7=CN)
 */
const handleBroadcastCs = async (bot, msg) => {
  const source = commandSource(msg);
  const parts = source.split(/\s+/).filter(Boolean);
  const cmd = (parts[0] || '').split('@')[0];
  const usage =
    'Cách dùng: /cs <mã tin> <mã tập|ID> <HH:mm> [days]\n' +
    'Hoặc reply: /cs <mã tập|ID> <HH:mm> [days]\n' +
    'days (tuỳ chọn): 1-5 / 3 / 2,5 / wd / we (1=T2…7=CN; , . : đều được)\n' +
    'TZ: Asia/Phnom_Penh (Campuchia)';

  if (cmd !== '/cs' || parts.length < 3) {
    await bot.sendMessage(msg.chat.id, usage);
    return;
  }

  const rest = parts.slice(1);
  let daysOfWeek = [];
  let timeHHmm = null;
  let middle;

  if (
    rest.length >= 2 &&
    parseDaysOfWeek(rest[rest.length - 1]) &&
    parseHHmm(rest[rest.length - 2])
  ) {
    daysOfWeek = parseDaysOfWeek(rest[rest.length - 1]);
    timeHHmm = parseHHmm(rest[rest.length - 2]);
    middle = rest.slice(0, -2);
  } else if (parseHHmm(rest[rest.length - 1])) {
    timeHHmm = parseHHmm(rest[rest.length - 1]);
    middle = rest.slice(0, -1);
  } else {
    await bot.sendMessage(
      msg.chat.id,
      'Giờ hoặc ngày không hợp lệ. Giờ: HH:mm; ngày: 1-5 / 3 / 2,5 / wd / we.'
    );
    return;
  }

  let msgCode = null;
  let fromChatId = null;
  let messageId = null;
  let messageIds = [];
  let target;

  if (middle.length === 1) {
    if (!msg.reply_to_message) {
      await bot.sendMessage(
        msg.chat.id,
        'Hãy reply tin cần gửi lịch, rồi /cs <mã tập|ID> <HH:mm> [days];\n' +
          'hoặc không reply: /cs <mã tin> <mã tập|ID> <HH:mm> [days].'
      );
      return;
    }
    target = middle[0];
    const album = await resolveAlbumMessageIds(msg.reply_to_message);
    if (!album.ok) {
      await bot.sendMessage(msg.chat.id, ALBUM_INCOMPLETE);
      return;
    }
    fromChatId = msg.reply_to_message.chat.id.toString();
    messageIds = album.messageIds;
    messageId = messageIds[0];
  } else if (middle.length >= 2) {
    msgCode = middle[0].toLowerCase();
    target = middle.slice(1).join(' ').trim();
    const saved = await BroadcastSavedMessage.findOne({ code: msgCode });
    if (!saved) {
      await bot.sendMessage(msg.chat.id, `Không tìm thấy tin "${msgCode}". Hãy /cm trước.`);
      return;
    }
    messageIds = normalizeMessageIds(saved.messageIds, saved.messageId);
  } else {
    await bot.sendMessage(msg.chat.id, usage);
    return;
  }

  if (!target) {
    await bot.sendMessage(msg.chat.id, 'Thiếu mã tập nhóm hoặc ID.');
    return;
  }

  const resolved = await resolveBroadcastTargets(target);
  if (!resolved.ok) {
    await bot.sendMessage(msg.chat.id, resolved.message);
    return;
  }

  const targetTrim = target.trim();
  // Cùng nguồn tin (msgCode hoặc reply) + cùng target → thay lịch cũ bằng lệnh mới
  const sourceFilter = msgCode
    ? { msgCode }
    : { fromChatId: String(fromChatId), messageId: Number(messageId) };
  const removed = await BroadcastSchedule.deleteMany({
    ...sourceFilter,
    target: targetTrim
  });
  const replaced = removed.deletedCount || 0;

  const createdBy = msg.from ? String(msg.from.id) : '';
  const row = await BroadcastSchedule.create({
    msgCode,
    fromChatId,
    messageId,
    messageIds,
    target: targetTrim,
    timeHHmm,
    daysOfWeek,
    enabled: true,
    lastFiredDate: null,
    createdBy
  });

  const albumNote = messageIds.length > 1 ? ` (album ${messageIds.length} ảnh)` : '';
  const srcLabel = describeScheduleSource(row);
  const daysLabel = formatDaysOfWeekLabel(daysOfWeek);
  const replaceNote = replaced
    ? `\nĐã thay ${replaced} lịch cũ (cùng tin/reply + cùng đích)`
    : '';
  await bot.sendMessage(
    msg.chat.id,
    `Đã cài lịch gửi (${SCHEDULE_TZ}):\n` +
      `#${row._id.toString().slice(-6)} ${timeHHmm} ${daysLabel} → ${targetTrim} ← ${srcLabel}${albumNote}\n` +
      `Số nhóm đích: ${resolved.targets.length}${replaceNote}`
  );
};

/**
 * /cslist
 */
const handleBroadcastCslist = async (bot, msg) => {
  const list = await BroadcastSchedule.find().sort({ timeHHmm: 1, createdAt: 1 }).lean();
  if (!list.length) {
    await bot.sendMessage(
      msg.chat.id,
      'Chưa có lịch. Cách dùng: /cs <mã tin> <mã tập|ID> <HH:mm> [days]\ndays vd: 1-5 / 3 / 2,5 / wd / we'
    );
    return;
  }
  const lines = list.map((row, i) => {
    const n = i + 1;
    const short = String(row._id).slice(-6);
    const on = row.enabled === false ? ' [tắt]' : '';
    const last = row.lastFiredDate ? ` last=${row.lastFiredDate}` : '';
    const daysLabel = formatDaysOfWeekLabel(row.daysOfWeek);
    return `${n}. #${short} ${row.timeHHmm} ${daysLabel} → ${row.target} ← ${describeScheduleSource(row)}${on}${last}`;
  });
  await sendTelegramChunks(
    bot,
    msg.chat.id,
    `Danh sách lịch gửi (${SCHEDULE_TZ}):\n${lines.join('\n')}\n\nXóa: /ds <số TT> hoặc /ds <mã ngắn>`
  );
};

/**
 * /ds <序号|短码>
 */
const handleBroadcastDs = async (bot, msg) => {
  const source = commandSource(msg);
  const arg = argsAfterCommand(source).trim();
  if (!arg) {
    await bot.sendMessage(msg.chat.id, 'Cách dùng: /ds <số TT> hoặc /ds <mã ngắn> (xem /cslist)');
    return;
  }

  const list = await BroadcastSchedule.find().sort({ timeHHmm: 1, createdAt: 1 });
  if (!list.length) {
    await bot.sendMessage(msg.chat.id, 'Không có lịch để xóa.');
    return;
  }

  let row = null;
  if (/^\d+$/.test(arg)) {
    const idx = Number(arg);
    if (idx >= 1 && idx <= list.length) {
      row = list[idx - 1];
    }
  }
  if (!row) {
    const needle = arg.replace(/^#/, '').toLowerCase();
    row = list.find((r) => String(r._id).toLowerCase().endsWith(needle)) || null;
  }
  if (!row) {
    await bot.sendMessage(msg.chat.id, `Không tìm thấy lịch "${arg}". Xem /cslist.`);
    return;
  }

  await BroadcastSchedule.deleteOne({ _id: row._id });
  await bot.sendMessage(
    msg.chat.id,
    `Đã xóa lịch #${String(row._id).slice(-6)} ${row.timeHHmm} → ${row.target}`
  );
};

module.exports = {
  isCmCommandSource,
  parseBroadcastGCommand,
  handleBroadcastCm,
  handleBroadcastG,
  handleBroadcastGlist,
  handleBroadcastCmlist,
  handleBroadcastSend,
  handleBroadcastDm,
  handleBroadcastDg,
  handleBroadcastCs,
  handleBroadcastCslist,
  handleBroadcastDs,
  fireBroadcastSchedule,
  rememberMediaGroup,
  getScheduleNowParts,
  getSaigonNowParts: getScheduleNowParts,
  parseHHmm,
  parseDaysOfWeek,
  formatDaysOfWeekLabel,
  SCHEDULE_TZ
};

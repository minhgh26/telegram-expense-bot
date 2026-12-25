import { VN_OFFSET_MS, sheetName } from '../config';
import { type Env, allowedChatIds } from '../env';
import { AuthExpiredError } from '../graph/auth';
import {
  type BackupFile, type BackupSource, backupName, createBackup, readBackupSource,
} from '../graph/backup';
import { samePurchases } from '../ai/same-purchase';
import {
  type MonthSheet, exactDuplicates, groupRows, pairsToCompare, splitReported,
} from '../graph/duplicates';
import { readSheet, readSheetOf } from '../graph/workbook';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { vnToday } from '../parse/date';
import type { VNMonth } from '../parse/month';
import { sendMessage } from '../telegram/api';
import { type DuplicateReport, backupFailedText, backupText } from '../telegram/backup-text';

/** Thứ Hai, 8 giờ sáng giờ VN. Cron 5 phút một nhịp nên trong giờ này có 12 lượt để thử lại. */
const BACKUP_WEEKDAY = 1;
const BACKUP_HOUR = 8;
const LAST_TICK_MINUTE = 55;

const pad = (n: number) => String(n).padStart(2, '0');

/** Tháng trước và tháng này: khoản ghi lùi ngày hầu như luôn rơi vào hai tháng này. */
function monthsToCheck(now: number): VNMonth[] {
  const { y, m } = vnToday(now);
  return [m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 }, { y, m }];
}

interface YearFile { year: number; source: BackupSource; name: string }

/** Đọc LẦN LƯỢT, cùng lý do với `/thang`: hai lượt song song có thể cùng đổi một refresh token. */
async function duplicateReport(
  env: Env, months: VNMonth[], files: YearFile[], onlyNew: boolean,
): Promise<DuplicateReport | null> {
  try {
    const sheets: MonthSheet[] = [];
    for (const { y, m } of months) {
      sheets.push({ name: sheetName(m), data: await readSheet(env, y, sheetName(m)) });
    }
    const current = groupRows(sheets);

    // Bot không lưu đã báo gì: bản sao lưu trước chính là file ở lần báo trước.
    const before: MonthSheet[] = [];
    for (const { y, m } of onlyNew ? months : []) {
      const file = files.find((f) => f.year === y)!;
      const last: BackupFile | undefined =
        file.source.existing.find((f) => f.name !== file.name);
      if (last) {
        before.push({ name: sheetName(m), data: await readSheetOf(env, last.id, sheetName(m)) });
      }
    }
    const previous = groupRows(before);
    return {
      ...splitReported(exactDuplicates(current), exactDuplicates(previous)),
      similar: await samePurchases(env, pairsToCompare(current, previous)),
    };
  } catch (err) {
    if (err instanceof AuthExpiredError) throw err;
    // Không đối chiếu được thì vẫn phải sao lưu.
    console.error('doi chieu dong trung that bai:', err);
    return null;
  }
}

/** Trả `false` khi mọi bản sao lưu của `stamp` đã có sẵn: lượt trước làm xong rồi, không báo lại. */
async function runBackup(
  env: Env, chatId: number, now: number, stamp: string, onlyNew: boolean,
): Promise<boolean> {
  const all = monthsToCheck(now);
  const months = all.filter(({ y }) => hasWorkbook(env, y));
  const missing = [...new Set(all.map(({ y }) => y))].filter((y) => !hasWorkbook(env, y));

  const files: YearFile[] = [];
  for (const year of new Set(months.map(({ y }) => y))) {
    const source = await readBackupSource(env, year);
    files.push({ year, source, name: backupName(source.base, stamp) });
  }
  const todo = files.filter((f) => !f.source.existing.some((e) => e.name === f.name));
  if (todo.length === 0) return false;

  const report = await duplicateReport(env, months, files, onlyNew);
  for (const f of todo) await createBackup(env, f.year, f.source, f.name);

  await sendMessage(env, chatId, backupText(
    files.map((f) => f.name), months.map(({ m }) => sheetName(m)), report,
    missing.map(missingWorkbookText),
  ));
  return true;
}

const failedText = (err: unknown, retry: string): string => backupFailedText(
  err instanceof AuthExpiredError
    ? 'Hết hiệu lực xác thực. Gửi /reauth để cấp quyền lại, rồi gửi /saoluu.'
    : retry,
);

const dayStamp = (now: number): string => {
  const { y, m, d } = vnToday(now);
  return `${y}-${pad(m)}-${pad(d)}`;
};

/** `/saoluu`: sao lưu ngay và báo mọi dòng nghi trùng, kể cả dòng đã báo tuần trước. */
export async function handleBackup(env: Env, chatId: number, now: number): Promise<void> {
  const vn = new Date(now + VN_OFFSET_MS);
  const stamp = `${dayStamp(now)} ${pad(vn.getUTCHours())}h${pad(vn.getUTCMinutes())}`;
  try {
    if (!await runBackup(env, chatId, now, stamp, false)) {
      await sendMessage(env, chatId, '🗄 Vừa sao lưu trong phút này rồi.');
    }
  } catch (err) {
    console.error('/saoluu that bai:', err);
    await sendMessage(env, chatId, failedText(err, 'Bạn thử lại /saoluu sau ít phút.'));
  }
}

/**
 * Chạy ở mỗi nhịp cron, chỉ làm việc trong giờ sao lưu của thứ Hai. Lỗi thì nhịp sau thử
 * lại; chỉ báo người dùng khi nhịp cuối của giờ đó vẫn lỗi. Không ném.
 */
export async function weeklyBackup(env: Env, now: number): Promise<void> {
  const vn = new Date(now + VN_OFFSET_MS);
  if (vn.getUTCDay() !== BACKUP_WEEKDAY || vn.getUTCHours() !== BACKUP_HOUR) return;
  const chatId = Number(allowedChatIds(env)[0]);
  if (!chatId) return;
  try {
    await runBackup(env, chatId, now, dayStamp(now), true);
  } catch (err) {
    console.error('sao luu hang tuan that bai:', err);
    if (vn.getUTCMinutes() >= LAST_TICK_MINUTE) {
      await sendMessage(env, chatId, failedText(err, 'Gửi /saoluu để thử lại.'));
    }
  }
}

import { parseAmount } from './amount';
import { deaccent } from './date';

/** Các tài khoản được kiểm, theo đúng thứ tự khi người dùng chỉ gõ ba số. */
export const ACCOUNTS = {
  timo: { label: 'Timo', aliases: ['timo'] },
  mb: { label: 'MBBank', aliases: ['mb', 'mbbank'] },
  zalo: { label: 'ZaloPay', aliases: ['zalo', 'zalopay'] },
} as const;
export type AccountKey = keyof typeof ACCOUNTS;
export const ACCOUNT_KEYS = Object.keys(ACCOUNTS) as AccountKey[];
export type Balances = Record<AccountKey, number>;

export type FundCommand =
  | { kind: 'show' } | { kind: 'off' } | { kind: 'check'; balances: Balances }
  | { kind: 'error'; error: string };

export const FUND_EXAMPLE = '<code>/quy timo 5tr2 mb 1tr zalo 300k</code>';
const USAGE = `Gõ ${FUND_EXAMPLE}, hoặc chỉ ba số theo thứ tự Timo, MBBank, ZaloPay.`;

const accountOf = (word: string): AccountKey | undefined =>
  ACCOUNT_KEYS.find((k) => (ACCOUNTS[k].aliases as readonly string[]).includes(word));

/** Số dư, `null` nếu không đọc được. Khác số tiền của một khoản ở chỗ số dư được phép bằng 0. */
function balanceOf(word: string): number | null | 'ambiguous' {
  if (/^0(k|đ|d)?$/i.test(word)) return 0;
  const a = parseAmount(word);
  if (!a) return null;
  return a.kind === 'exact' ? a.amount : 'ambiguous';
}

/** Phần chữ sau `/quy`. Thiếu, thừa hay sai một chỗ thì không nhận số nào. */
export function parseFundCommand(args: string): FundCommand {
  const fail = (why: string): FundCommand => ({ kind: 'error', error: `${why} Chưa lưu gì. ${USAGE}` });
  const words = args.normalize('NFC').split(/\s+/).map((w) => w.replace(/[:;,=]+$/, '')).filter(Boolean);
  if (!words.length) return { kind: 'show' };
  if (words.length === 1 && deaccent(words[0]!) === 'tat') return { kind: 'off' };

  const found: Partial<Balances> = {};
  const named = words.some((w) => accountOf(w.toLowerCase()));
  if (!named && words.length !== ACCOUNT_KEYS.length) return fail('Cần đủ ba số dư.');
  let account: AccountKey | undefined;
  for (const [i, word] of words.entries()) {
    if (named && !account) {
      account = accountOf(word.toLowerCase());
      if (!account) return fail('Không hiểu tin này.');
      if (found[account] !== undefined) return fail(`${ACCOUNTS[account].label} có hai số dư.`);
      continue;
    }
    const key = account ?? ACCOUNT_KEYS[i]!;
    const amount = balanceOf(word);
    if (amount === 'ambiguous') {
      return fail(`Số dư ${ACCOUNTS[key].label} chưa rõ là nghìn hay đồng, bạn gõ 3000k hoặc 3.000 chẳng hạn.`);
    }
    if (amount === null) return fail(`Không đọc được số dư ${ACCOUNTS[key].label}.`);
    found[key] = amount;
    account = undefined;
  }
  const missing = ACCOUNT_KEYS.filter((k) => found[k] === undefined);
  if (missing.length) return fail(`Còn thiếu số dư ${missing.map((k) => ACCOUNTS[k].label).join(', ')}.`);
  return { kind: 'check', balances: found as Balances };
}

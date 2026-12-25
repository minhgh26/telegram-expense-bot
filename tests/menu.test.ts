import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES } from '../src/config';
import type { Env } from '../src/env';
// @ts-expect-error ?raw của Vite: đọc file dưới dạng chữ, TypeScript không biết.
import routerSource from '../src/router.ts?raw';
import { MENU, registerMenu } from '../src/telegram/menu';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('menu "/" của Telegram', () => {
  it('có đủ lệnh ghi và mọi lệnh router nhận', () => {
    const routed = [...(routerSource as string).matchAll(/\/\^\\\/([a-z_]+)/g)].map((m) => m[1]!);
    expect(routed).toContain('saoluu');
    expect(MENU.map(([c]) => c).sort())
      .toEqual([...new Set([...Object.keys(CATEGORIES), ...routed])].sort());
  });

  it('đúng luật Telegram: tên a-z 0-9 _, tối đa 32; mô tả 1–256 ký tự', () => {
    for (const [command, description] of MENU) {
      expect(command).toMatch(/^[a-z0-9_]{1,32}$/);
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(256);
    }
  });

  it('lỗi thì lần sau thử lại; xong rồi thì không gọi nữa', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const call = vi.fn()
      .mockRejectedValueOnce(new Error('mạng'))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValue(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', call);
    for (let i = 0; i < 5; i++) await registerMenu({ TELEGRAM_BOT_TOKEN: 'B' } as Env);
    expect(call).toHaveBeenCalledTimes(3);
    expect(call.mock.calls[2]![0]).toContain('/setMyCommands');
  });
});

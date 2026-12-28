// @ts-expect-error: dự án không cài @types/node. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';

/** D1 giả trên SQLite thật. `failSql`: câu lệnh chứa chuỗi này ném lỗi khi chạy; trong batch thì cả batch bị huỷ. */
export function d1Of(
  sqlite: DatabaseSync, opts: { failSql?: string; queries?: { sql: string; args: unknown[] }[] } = {},
): D1Database {
  const run = (sql: string, args: unknown[]) => {
    opts.queries?.push({ sql, args });
    if (opts.failSql && sql.includes(opts.failSql)) throw new Error('D1 boom');
    return sqlite.prepare(sql);
  };
  const statement = (sql: string, args: unknown[]) => ({
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => run(sql, args).get(...args) ?? null,
    all: async () => ({ results: run(sql, args).all(...args) }),
    run: async () => ({ meta: { changes: Number(run(sql, args).run(...args).changes) } }),
    inBatch: async () => (/^\s*SELECT/i.test(sql)
      ? { results: run(sql, args).all(...args), meta: { changes: 0 } }
      : { results: [], meta: { changes: Number(run(sql, args).run(...args).changes) } }),
  });
  return {
    prepare: (sql: string) => statement(sql, []),
    batch: async (list: ReturnType<typeof statement>[]) => {
      sqlite.exec('SAVEPOINT b');
      try {
        const out = [];
        for (const s of list) out.push(await s.inBatch());
        sqlite.exec('RELEASE b');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK TO b; RELEASE b');
        throw err;
      }
    },
  } as unknown as D1Database;
}

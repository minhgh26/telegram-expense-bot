// Chỉ khai những gì test dùng. Không kéo @types/node vào: nó khai lại các kiểu toàn cục
// (fetch, Response...) mà code Worker lấy từ @cloudflare/workers-types.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(path: string): string[];
}
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      get(...args: any[]): unknown;
      all(...args: any[]): unknown[];
      run(...args: any[]): { changes: number | bigint };
    };
  }
}

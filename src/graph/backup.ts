import type { Env } from '../env';
import { GraphError, graphFetch } from './client';
import { missingWorkbookText, workbookIdOf } from './workbook-year';

/** Thư mục chứa bản sao lưu, nằm cạnh file gốc trên OneDrive. */
export const BACKUP_FOLDER = 'Sao lưu';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface BackupFile { id: string; name: string }

export interface BackupSource {
  /** Tên file gốc, bỏ đuôi `.xlsx` */
  base: string;
  parentId: string;
  /** Các bản sao lưu đã có của riêng file này, mới nhất trước */
  existing: BackupFile[];
}

const folderPath = (parentId: string) =>
  `/me/drive/items/${parentId}:/${encodeURIComponent(BACKUP_FOLDER)}`;

/** `stamp` bắt đầu bằng ngày dạng năm-tháng-ngày nên xếp theo tên cũng là xếp theo thời gian. */
export const backupName = (base: string, stamp: string): string => `${base} - ${stamp}.xlsx`;

export async function readBackupSource(env: Env, year: number): Promise<BackupSource> {
  const id = workbookIdOf(env, year);
  if (!id) throw new Error(missingWorkbookText(year));
  const item = (await graphFetch(env, `/me/drive/items/${id}?$select=name,parentReference`)) as {
    name: string; parentReference: { id: string };
  };
  const base = item.name.replace(/\.xlsx$/i, '');
  const parentId = item.parentReference.id;

  let files: BackupFile[] = [];
  try {
    const r = (await graphFetch(
      env, `${folderPath(parentId)}:/children?$select=id,name&$orderby=name desc&$top=200`,
    )) as { value: BackupFile[] };
    files = r.value;
  } catch (err) {
    // Chưa sao lưu lần nào thì chưa có thư mục.
    if (!(err instanceof GraphError && err.status === 404)) throw err;
  }
  const existing = files
    .filter((f) => f.name.startsWith(`${base} - `))
    .sort((a, b) => (a.name < b.name ? 1 : -1));
  return { base, parentId, existing };
}

/**
 * Tải file gốc về rồi đăng lên thành file mới. Không dùng lệnh `copy` của Graph vì lệnh đó
 * chạy nền, trả lời trước khi có file. `conflictBehavior=fail`: không bao giờ ghi đè bản cũ.
 */
export async function createBackup(
  env: Env, year: number, source: BackupSource, name: string,
): Promise<void> {
  // Link tải có chữ ký sẵn và chỉ sống ngắn, nên lấy ngay trước khi tải.
  const item = (await graphFetch(env, `/me/drive/items/${workbookIdOf(env, year)}`)) as {
    '@microsoft.graph.downloadUrl'?: string;
  };
  const url = item['@microsoft.graph.downloadUrl'];
  if (!url) throw new Error('Graph không trả về link tải file gốc');
  const res = await fetch(url);
  if (!res.ok) throw new GraphError(`Tải file gốc thất bại: ${res.status}`, res.status);
  const bytes = await res.arrayBuffer();
  // File .xlsx là file zip, luôn mở đầu bằng "PK". Không phải thì đó là trang lỗi, đừng lưu.
  const head = new Uint8Array(bytes.slice(0, 2));
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('Nội dung tải về không phải file Excel');

  try {
    await graphFetch(env, `/me/drive/items/${source.parentId}/children`, {
      method: 'POST',
      body: JSON.stringify({
        name: BACKUP_FOLDER, folder: {}, '@microsoft.graph.conflictBehavior': 'fail',
      }),
    });
  } catch (err) {
    if (!(err instanceof GraphError && err.status === 409)) throw err;
  }

  await graphFetch(
    env,
    `${folderPath(source.parentId)}/${encodeURIComponent(name)}:/content`
    + '?@microsoft.graph.conflictBehavior=fail',
    { method: 'PUT', headers: { 'content-type': XLSX }, body: bytes },
  );
}

/** EXE(Electron)에서만 있는 Log 폴더 읽기 기능 — 웹 대시보드에서는 undefined */
export interface LogFolderEntry {
  name: string;
  size: number;
  mtimeMs: number;
}
export interface LogReadItem {
  name: string;
  data?: Uint8Array;
  mtimeMs?: number;
  error?: string;
}
export interface PecvdDesktop {
  getLogFolder: () => Promise<{ dir: string; saved: boolean; isDefault: boolean }>;
  setLogFolder: (dir: string) => Promise<{ ok: boolean; dir?: string; error?: string }>;
  listLogFolder: (dir: string) => Promise<{ ok: boolean; dir?: string; files?: LogFolderEntry[]; error?: string }>;
  readLogFiles: (dir: string, names: string[]) => Promise<LogReadItem[]>;
}

export const getDesktop = (): PecvdDesktop | undefined =>
  (window as unknown as { pecvdDesktop?: PecvdDesktop }).pecvdDesktop;

/** 불러오기 결과 (App → 버튼) */
export interface UploadReport {
  added: number;
  failed: { name: string; error: string }[];
}

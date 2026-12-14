// EXE 전용: 화면(대시보드)에서 Log 폴더를 읽을 수 있게 하는 다리
// - 읽기만 가능 (원본 Log 파일은 절대 수정·삭제하지 않음)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pecvdDesktop', {
  /** 저장된 Log 폴더 경로 (없으면 기본 경로) */
  getLogFolder: () => ipcRenderer.invoke('logdir:get'),
  /** Log 폴더 경로 저장 (각자 PC 사용자 폴더에 저장) */
  setLogFolder: dir => ipcRenderer.invoke('logdir:set', dir),
  /** 폴더 안 Log 파일 목록 (CSV·Excel) */
  listLogFolder: dir => ipcRenderer.invoke('logdir:list', dir),
  /** 파일 읽기 (이름 목록) */
  readLogFiles: (dir, names) => ipcRenderer.invoke('logdir:read', dir, names),
});

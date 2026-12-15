/**
 * zip 파일 안의 파일 꺼내기 (브라우저 내장 기능만 사용, 외부 라이브러리 없음)
 * - 지원: 무압축(stored) · deflate (일반 zip, 반디집·알집·Windows 압축)
 * - 한글 파일 이름: UTF-8 표시가 없으면 CP949(EUC-KR)로 해석
 * - 암호 걸린 zip, 4GB 넘는 zip(Zip64)은 지원하지 않음
 */
export interface ZipEntry {
  /** zip 안 경로 (폴더 포함) */
  path: string;
  /** 파일 이름만 */
  name: string;
  data: Uint8Array;
}

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

const decodeName = (bytes: Uint8Array, utf8Flag: boolean): string => {
  if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
};

const inflateRaw = async (data: Uint8Array): Promise<Uint8Array> => {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(out).arrayBuffer());
};

export const isZipName = (name: string) => /\.zip$/i.test(name);

/** zip 안 파일 목록 + 내용. filter로 꺼낼 파일만 고르면 나머지는 풀지 않음 */
export async function readZip(buf: ArrayBuffer, filter: (path: string, name: string) => boolean = () => true): Promise<ZipEntry[]> {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  // 끝부분에서 '중앙 디렉터리 끝' 표시 찾기
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip 파일 형식이 아닙니다.');
  const count = u16(view, eocd + 10);
  let p = u32(view, eocd + 16);
  if (p === 0xffffffff) throw new Error('너무 큰 zip(4GB 이상)은 지원하지 않습니다.');

  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (u32(view, p) !== 0x02014b50) throw new Error('zip 목록을 읽을 수 없습니다.');
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const compSize = u32(view, p + 20);
    const nameLen = u16(view, p + 28);
    const extraLen = u16(view, p + 30);
    const commentLen = u16(view, p + 32);
    const localOff = u32(view, p + 42);
    const path = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    p += 46 + nameLen + extraLen + commentLen;

    if (path.endsWith('/')) continue; // 폴더
    const name = path.split('/').pop() || path;
    if (!filter(path, name)) continue;
    if (flags & 0x1) throw new Error(`암호가 걸린 zip은 열 수 없습니다 (${name})`);

    const lNameLen = u16(view, localOff + 26);
    const lExtraLen = u16(view, localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`지원하지 않는 압축 방식입니다 (${name})`);
    out.push({ path, name, data });
  }
  return out;
}

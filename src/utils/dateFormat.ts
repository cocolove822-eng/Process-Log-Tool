/** Log 날짜를 'YY-MM-DD'(예: 26-08-04) 형태로 통일 */
export function toYYMMDD(raw: string | undefined | null): string {
  const s = (raw ?? '').replace(/^[^0-9]+/, '').trim();
  if (!s) return '';
  const m = s.match(/^(?:20)?(\d{2})[-/.]?(\d{1,2})[-/.]?(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s.replace(/^\d{4}-?/, '');
}

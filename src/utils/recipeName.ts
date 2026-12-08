/**
 * 화면 표시용 Recipe 이름
 * - 폴더가 붙은 이름(예: 'ILD\IRUJA_IT_BUF_BBN')은 폴더('ILD\')와 맨 앞 묶음('IRUJA_')을 떼고 'IT_BUF_BBN'만 표시
 * - 폴더가 없는 이름(예: 'A4_a-Si_3layer_sih4')은 그대로 표시
 * - 원본 이름은 마우스를 올리면(title) 볼 수 있게 각 화면에서 따로 보여줌
 */
export function displayRecipeName(name: string | null | undefined): string {
  const raw = (name ?? '').trim();
  if (!raw) return '';
  const cut = Math.max(raw.lastIndexOf('\\'), raw.lastIndexOf('/'));
  if (cut < 0) return raw;
  const base = raw.slice(cut + 1);
  const parts = base.split('_');
  // 맨 앞 묶음을 떼도 2개 이상 남을 때만 (예: IRUJA_IT_GI → IT_GI)
  return parts.length >= 3 ? parts.slice(1).join('_') : base || raw;
}

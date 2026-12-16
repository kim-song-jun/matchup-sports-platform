/**
 * 글자를 클립보드에 넣는다. 거부(권한·포커스 없음)와 API 부재(비보안 출처)를 같은 실패로 보고 false 를 돌려준다 —
 * 부르는 쪽은 실패하면 글자를 선택해 두거나 직접 복사하라고 알린다.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

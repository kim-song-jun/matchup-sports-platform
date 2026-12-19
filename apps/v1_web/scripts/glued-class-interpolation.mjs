/**
 * className 템플릿에서 클래스 이름 바로 뒤에 `${` 가 공백 없이 붙은 곳을 찾는다.
 *
 * Tailwind 스캐너는 소스 텍스트를 공백·따옴표·백틱으로 잘라 후보를 줍는다. 클래스 바로 뒤에 보간이 붙어
 * 있으면 후보가 `클래스${식` 모양이 되어 유효한 클래스로 인식되지 않고, 그 유틸리티의 CSS 가 만들어지지
 * 않는다. 런타임 문자열은 보간이 공백을 직접 내보내서 멀쩡히 보이므로 코드 리뷰로도, 테스트로도 안 잡힌다.
 *
 * 걸리는 것: className 값·클래스 변수(`...Class`)·cn/clsx 인자인 템플릿 리터럴 안에서, 공백이나 여는
 * 백틱으로 시작하는 정적 토큰이 영숫자·`]`·`)`·`%` 로 끝난 채 `${` 로 이어지는 모양.
 * 안 걸리는 것: `tm-badge-${tone}` 처럼 하이픈 따위로 끝나 의도적으로 이어 붙이는 동적 접미사,
 * 경로·id·날짜 같은 className 이 아닌 템플릿, 손으로 쓴 CSS 가 정의한 클래스(`customClasses`) —
 * 그 클래스는 Tailwind 가 만드는 것이 아니라서 스캐너가 놓쳐도 스타일이 그대로 붙는다.
 */

const CLASS_CONTEXT = [
  /\bclassName\s*=\s*\{\s*$/,
  /\bclass\s*=\s*\{\s*$/,
  /\bclassName\s*:\s*$/,
  /[\w$]*(?:Class|Classes|ClassName|CLASS|CLASSES)\w*\s*[:=]\s*$/,
  /\b(?:cn|clsx|cx|twMerge|classNames)\(\s*(?:[^()]*,\s*)?$/,
];
const TOKEN_END = /[A-Za-z0-9\])%]$/;

/** `className={ ... }` 안에서 아직 닫히지 않은 자리인가 — 삼항·논리식 안의 템플릿도 className 값이다. */
function insideClassNameExpression(before) {
  const open = Math.max(before.lastIndexOf('className={'), before.lastIndexOf('class={'));
  if (open === -1) return false;
  let depth = 1;
  for (let i = before.indexOf('{', open) + 1; i < before.length; i++) {
    if (before[i] === '{') depth += 1;
    else if (before[i] === '}') depth -= 1;
    if (depth === 0) return false;
  }
  return true;
}

/** @param {string} before 템플릿 리터럴 시작 바로 앞의 소스 */
function inClassContext(before) {
  const tail = before.slice(-160).replace(/\s+$/, '');
  return CLASS_CONTEXT.some((re) => re.test(tail)) || insideClassNameExpression(before);
}

/**
 * @param {string} source
 * @param {{ customClasses?: ReadonlySet<string> }} [options]
 * @returns {{ line: number, token: string }[]}
 */
export function findGluedClassInterpolations(source, { customClasses = new Set() } = {}) {
  const found = [];
  const lineAt = (index) => source.slice(0, index).split('\n').length;

  // 토크나이저: 문자열·주석·템플릿(중첩 포함)만 구분한다. 정규식 리터럴·JSX 텍스트는 따로 다루지 않으므로
  // 그 안의 백틱은 오탐을 낼 수 있다 — 이 저장소 소스에는 그런 모양이 없다.
  function scanTemplate(start) {
    // start 는 여는 백틱의 위치. 닫는 백틱 다음 위치를 돌려준다.
    const context = inClassContext(source.slice(0, start));
    let i = start + 1;
    let chunkStart = i;
    while (i < source.length) {
      const c = source[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') return i + 1;
      if (c === '$' && source[i + 1] === '{') {
        if (context) {
          const chunk = source.slice(chunkStart, i);
          const run = /\S+$/.exec(chunk);
          const leftEdge = run && (run.index > 0 ? /\s/.test(chunk[run.index - 1]) : chunkStart === start + 1);
          if (run && leftEdge && TOKEN_END.test(run[0]) && !customClasses.has(run[0])) found.push({ line: lineAt(i), token: run[0] });
        }
        i = scanExpression(i + 2);
        chunkStart = i;
        continue;
      }
      i += 1;
    }
    return i;
  }

  function scanExpression(from) {
    let depth = 1;
    let i = from;
    while (i < source.length && depth > 0) {
      const c = source[i];
      if (c === '`') { i = scanTemplate(i); continue; }
      if (c === '"' || c === "'") { i = skipString(i); continue; }
      if (c === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i); if (i === -1) return source.length; continue; }
      if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      i += 1;
    }
    return i;
  }

  function skipString(start) {
    const quote = source[start];
    let i = start + 1;
    while (i < source.length) {
      if (source[i] === '\\') { i += 2; continue; }
      if (source[i] === quote || source[i] === '\n') return i + 1;
      i += 1;
    }
    return i;
  }

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '`') { i = scanTemplate(i); continue; }
    if (c === '"' || c === "'") {
      // JSX 텍스트의 아포스트로피(`don't`)가 문자열로 읽히지 않게, 줄바꿈에서 멈춘다(skipString).
      i = skipString(i);
      continue;
    }
    if (c === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i); if (i === -1) break; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
    i += 1;
  }
  return found;
}

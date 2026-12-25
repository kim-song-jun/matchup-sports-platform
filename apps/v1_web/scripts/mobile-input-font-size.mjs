/**
 * iOS Safari zooms the page when a text field under 16px takes focus. This module finds text inputs and
 * textareas whose font size at a phone width (390px) is below 16px, in the two places sizes come from:
 * hand-written CSS classes and Tailwind utilities on the element.
 *
 * Static analysis only: a size that comes from `inherit`, `calc()` or a parent is "unknown" and is not
 * judged here, so a class on a text input needs its own explicit size at phone widths (see
 * `findUncoveredInputElements`).
 */

export const PHONE_WIDTH = 390;
export const MIN_INPUT_FONT_PX = 16;

// Input types that never take typed text, so focusing them cannot zoom the page.
const NON_TEXT_TYPES = new Set(['checkbox', 'radio', 'range', 'file', 'hidden', 'button', 'submit', 'reset', 'image', 'color']);
const TRANSPARENT_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'scope', 'starting-style']);

/** Same length, so offsets and line numbers still point into the original file. */
export function blankCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * Flattens CSS into style rules with the media conditions they sit under.
 * @returns {{ selector: string, media: string[], body: string, offset: number }[]}
 */
export function parseCssRules(css) {
  const rules = [];
  const walk = (text, base, media) => {
    let prelude = '';
    let preludeStart = 0;
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '{') {
        let depth = 1;
        let j = i + 1;
        while (j < text.length && depth > 0) {
          if (text[j] === '{') depth += 1;
          else if (text[j] === '}') depth -= 1;
          j += 1;
        }
        const body = text.slice(i + 1, j - 1);
        const head = prelude.trim();
        if (head.startsWith('@')) {
          const name = /^@([\w-]+)/.exec(head)?.[1];
          if (name && TRANSPARENT_AT_RULES.has(name)) {
            walk(body, base + i + 1, name === 'media' ? [...media, head.slice(6).trim()] : media);
          }
        } else if (head) {
          rules.push({ selector: head, media, body, offset: base + preludeStart });
        }
        prelude = '';
        i = j;
        preludeStart = i;
        continue;
      }
      if (ch === ';' || ch === '}') {
        prelude = '';
        i += 1;
        preludeStart = i;
        continue;
      }
      if (!prelude.trim()) preludeStart = i;
      prelude += ch;
      i += 1;
    }
  };
  walk(css, 0, []);
  return rules;
}

/** `prop: value` pairs of a rule body, ignoring nested blocks and `;` inside parentheses or quotes. */
export function parseDeclarations(body) {
  const decls = [];
  let depthParen = 0;
  let depthBrace = 0;
  let quote = '';
  let start = 0;
  const flush = (end) => {
    const piece = body.slice(start, end);
    start = end + 1;
    if (piece.includes('{') || piece.includes('}')) return;
    const colon = piece.indexOf(':');
    if (colon === -1) return;
    decls.push({ prop: piece.slice(0, colon).trim().toLowerCase(), value: piece.slice(colon + 1).trim() });
  };
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depthParen += 1;
    else if (c === ')') depthParen -= 1;
    else if (c === '{') depthBrace += 1;
    else if (c === '}') depthBrace -= 1;
    else if (c === ';' && depthParen === 0 && depthBrace === 0) flush(i);
  }
  flush(body.length);
  return decls;
}

/** First definition of every `--name: value` in the given CSS texts. */
export function collectTokenValues(cssTexts) {
  const tokens = new Map();
  for (const css of cssTexts) {
    for (const m of css.matchAll(/(?:^|[\s;{])(--[a-zA-Z0-9_-]+)\s*:\s*([^;{}]+)/g)) {
      if (!tokens.has(m[1])) tokens.set(m[1], m[2].trim());
    }
  }
  return tokens;
}

/** A length in px, or null when it cannot be known statically (inherit, calc, em, %, unknown token). */
export function resolveFontPx(value, tokens, depth = 0) {
  const v = value.trim().replace(/\s*!important$/i, '');
  const px = /^(\d*\.?\d+)px$/.exec(v);
  if (px) return parseFloat(px[1]);
  const rem = /^(\d*\.?\d+)rem$/.exec(v);
  if (rem) return parseFloat(rem[1]) * 16;
  const ref = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)$/.exec(v);
  if (ref && depth < 5) {
    const defined = tokens.get(ref[1]);
    if (defined !== undefined) return resolveFontPx(defined, tokens, depth + 1);
    if (ref[2] !== undefined) return resolveFontPx(ref[2], tokens, depth + 1);
  }
  return null;
}

/** Whether a media query list can match a phone-width viewport. Unknown features count as matching. */
export function mediaAppliesAtPhone(conditions) {
  return conditions.every((condition) =>
    condition.split(',').some((alternative) => {
      if (/\bprint\b/i.test(alternative)) return false;
      for (const m of alternative.matchAll(/\(\s*(min|max)-width\s*:\s*(\d*\.?\d+)(px|em|rem)\s*\)/gi)) {
        const limit = parseFloat(m[2]) * (m[3].toLowerCase() === 'px' ? 1 : 16);
        if (m[1].toLowerCase() === 'min' ? PHONE_WIDTH < limit : PHONE_WIDTH > limit) return false;
      }
      for (const m of alternative.matchAll(/\(\s*width\s*(<=|>=|<|>)\s*(\d*\.?\d+)(px|em|rem)\s*\)/gi)) {
        const limit = parseFloat(m[2]) * (m[3].toLowerCase() === 'px' ? 1 : 16);
        const ok = { '<=': PHONE_WIDTH <= limit, '<': PHONE_WIDTH < limit, '>=': PHONE_WIDTH >= limit, '>': PHONE_WIDTH > limit }[m[1]];
        if (!ok) return false;
      }
      return true;
    }),
  );
}

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * The element a selector styles: its last compound (after the last combinator), without
 * pseudo-elements. Returns null for pseudo-element selectors (`::placeholder` does not size the field).
 * @returns {{ classes: string[], tag: string | null, type: string | null, key: string } | null}
 */
export function describeSelectorSubject(selector) {
  let flat = selector.replace(/:(?:not|is|where|has)\(([^()]|\([^()]*\))*\)/g, '');
  flat = flat.replace(/\s+/g, ' ').trim();
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < flat.length; i += 1) {
    const c = flat[i];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (depth === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) cut = i + 1;
  }
  const compound = flat.slice(cut).trim();
  if (!compound || /::|:(?:before|after|first-line|first-letter)\b/.test(compound)) return null;
  const type = /\[\s*type\s*=\s*["']?([\w-]+)["']?\s*\]/i.exec(compound)?.[1]?.toLowerCase() ?? null;
  const bare = compound.replace(/\[[^\]]*\]/g, '');
  const classes = [...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
  const tag = /^([a-zA-Z][\w-]*)/.exec(bare)?.[1]?.toLowerCase() ?? null;
  const hasState = /(?<!:):[a-z-]+/i.test(bare);
  const noStrings = flat.replace(/\[[^\]]*\]/g, ' [a] ');
  const specificity =
    (noStrings.match(/#[\w-]+/g) ?? []).length * 10000 +
    ((noStrings.match(/\.[\w-]+/g) ?? []).length + (noStrings.match(/\[a\]/g) ?? []).length + (noStrings.match(/(?<!:):[a-z-]+/gi) ?? []).length) * 100 +
    (noStrings.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
  return { classes, tag, type, hasState, hasAncestors: cut > 0, specificity };
}

function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

/**
 * Every rule that sets a size at phone width, flattened for the checks below.
 * @param {{ file: string, text: string }[]} cssFiles comments already blanked
 */
export function collectFontSizeRules(cssFiles, tokens) {
  const found = [];
  for (const { file, text } of cssFiles) {
    parseCssRules(text).forEach((rule, order) => {
      if (!mediaAppliesAtPhone(rule.media)) return;
      const decls = parseDeclarations(rule.body);
      let value = decls.filter((d) => d.prop === 'font-size').at(-1)?.value;
      if (value === undefined) {
        const shorthand = decls.filter((d) => d.prop === 'font').at(-1)?.value;
        value = shorthand ? /(?:^|\s)(\d*\.?\d+(?:px|rem))(?=$|\s|\/)/.exec(shorthand)?.[1] : undefined;
      }
      if (value === undefined) return;
      const px = resolveFontPx(value, tokens);
      for (const selector of splitTopLevel(rule.selector, ',')) {
        const subject = describeSelectorSubject(selector);
        if (!subject) continue;
        found.push({ file, order, line: lineOf(text, rule.offset), selector, value, px, subject });
      }
    });
  }
  return found;
}

/**
 * The font size a text field gets at phone width from the stylesheet, by the cascade the browser applies:
 * highest specificity wins, then later in the same file. Rules that depend on an ancestor are only
 * considered when they name one of the field's own classes, and state rules (`:focus`) are left out.
 * @param {{ classes: string[], tag: string, type: string | null }} field
 * @param {ReturnType<typeof collectFontSizeRules>} sized
 * @returns {{ status: 'none' } | { status: 'unknown' } | { status: 'ambiguous' } | { status: 'sized', px: number, rule: object }}
 */
export function phoneFontSizeOf(field, sized) {
  const own = new Set(field.classes);
  const matching = sized.filter(({ subject }) => {
    if (subject.hasState) return false;
    if (subject.tag && subject.tag !== field.tag) return false;
    if (subject.type && subject.type !== field.type) return false;
    if (subject.classes.some((c) => !own.has(c))) return false;
    if (subject.hasAncestors && subject.classes.length === 0) return false;
    return true;
  });
  if (!matching.length) return { status: 'none' };
  const top = Math.max(...matching.map((r) => r.subject.specificity));
  const tied = matching.filter((r) => r.subject.specificity === top);
  const files = new Set(tied.map((r) => r.file));
  const winner = files.size === 1 ? tied.reduce((a, b) => (b.order > a.order ? b : a)) : null;
  if (!winner) {
    const sizes = new Set(tied.map((r) => r.px));
    return sizes.size === 1 && !sizes.has(null) ? { status: 'sized', px: tied[0].px, rule: tied[0] } : { status: 'ambiguous' };
  }
  return winner.px === null ? { status: 'unknown' } : { status: 'sized', px: winner.px, rule: winner };
}

/** Index of the `>` that closes the JSX tag opened at `from`, counting quotes and `{}` depth. */
function tagEnd(src, from) {
  let depth = 0;
  let quote = '';
  for (let k = from; k < src.length; k += 1) {
    const c = src[k];
    if (quote) {
      if (c === '\\') k += 1;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === '>' && depth === 0 && src[k - 1] !== '=') return k;
  }
  return -1;
}

/** Same-file `const NAME = 'classes'` strings, so `className={NAME}` can be read. */
function collectStringConstants(src) {
  const consts = new Map();
  for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:\[\s*)?((?:'[^'\n]*'|"[^"\n]*"|`[^`]*`)(?:\s*(?:\+|,)\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`]*`))*)/g)) {
    consts.set(m[1], m[2]);
  }
  return consts;
}

/**
 * Text inputs and textareas in a TSX source with the class text of their `className` (string literals plus
 * same-file string constants it references).
 * @returns {{ line: number, tag: string, type: string | null, classText: string, usesUnknownClassSource: boolean, inlineFont: string | null }[]}
 */
export function findTextFieldElements(src) {
  const consts = collectStringConstants(src);
  const found = [];
  for (const m of src.matchAll(/<(input|textarea)(?=[\s/>])/g)) {
    const end = tagEnd(src, m.index + m[0].length);
    if (end === -1) continue;
    const attrs = src.slice(m.index + m[0].length, end);
    const type = /\btype\s*=\s*(?:"([\w-]+)"|'([\w-]+)')/.exec(attrs);
    const typeValue = (type?.[1] ?? type?.[2] ?? null)?.toLowerCase() ?? null;
    if (m[1] === 'input' && typeValue && NON_TEXT_TYPES.has(typeValue)) continue;
    const classAttr = /\bclassName\s*=\s*(?:"([^"]*)"|\{((?:[^{}]|\{[^{}]*\})*)\})/.exec(attrs);
    let classText = '';
    let unknown = false;
    if (classAttr) {
      if (classAttr[1] !== undefined) classText = classAttr[1];
      else {
        const expr = classAttr[2];
        classText = [...expr.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((s) => s[1] ?? s[2] ?? s[3]).join(' ');
        for (const id of expr.replace(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g, ' ').matchAll(/[A-Za-z_$][\w$]*/g)) {
          const value = consts.get(id[0]);
          if (value !== undefined) classText += ' ' + [...value.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((s) => s[1] ?? s[2] ?? s[3]).join(' ');
        }
        for (const id of expr.replace(/\$\{[^}]*\}/g, ' ').replace(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g, ' ').matchAll(/[A-Za-z_$][\w$]*/g)) {
          if (!consts.has(id[0]) && /^[a-z]/.test(id[0]) && !['cn', 'clsx', 'cx', 'twMerge', 'classNames', 'join', 'filter', 'Boolean', 'props', 'className'].includes(id[0]) && id[0].length > 3) unknown = true;
        }
      }
    }
    const inline = /\bfontSize\s*:\s*(?:(\d*\.?\d+)(?![\w.])|'([^']+)'|"([^"]+)")/.exec(attrs);
    const inlineFont = inline ? (inline[1] !== undefined ? `${inline[1]}px` : inline[2] ?? inline[3]) : null;
    found.push({ line: lineOf(src, m.index), tag: m[1], type: typeValue, classText, usesUnknownClassSource: unknown, inlineFont });
  }
  return found;
}

/** `tm-*` class names written literally on a text field. */
export function textFieldClassNames(classText) {
  return [...classText.matchAll(/(?<![\w-])(tm-[\w-]+)/g)].map((m) => m[1]);
}

const TAILWIND_NAMED_SIZE = { 'text-xs': 12, 'text-sm': 14, 'text-base': 16, 'text-lg': 18, 'text-xl': 20 };

/**
 * Tailwind font-size utilities on a field that apply at phone width, as px (null when unknown).
 * Variants that need a wider viewport (`md:`, `sm:`) are ignored; `max-*:` variants are phone-wide.
 * @returns {number[]}
 */
export function tailwindPhoneFontSizes(classText, tokens) {
  const sizes = [];
  for (const raw of classText.split(/\s+/).filter(Boolean)) {
    const parts = splitTopLevel(raw, ':');
    const utility = parts.at(-1);
    const variants = parts.slice(0, -1);
    if (variants.some((v) => !v.startsWith('max-'))) continue;
    let px;
    const length = /^text-\[length:(.+)\]$/.exec(utility);
    const arbitrary = /^text-\[(\d*\.?\d+)px\]$/.exec(utility);
    if (length) px = resolveFontPx(length[1], tokens);
    else if (arbitrary) px = parseFloat(arbitrary[1]);
    else if (utility in TAILWIND_NAMED_SIZE) px = TAILWIND_NAMED_SIZE[utility];
    else continue;
    if (px !== null && px !== undefined) sizes.push(px);
  }
  return sizes;
}

/**
 * Text fields whose phone-width font size is below 16px, or that give no explicit size to the stylesheet.
 * The stylesheet wins over Tailwind utilities (they sit in a cascade layer, hand-written rules do not),
 * and an inline `fontSize` wins over both. A field whose classes come from another file is not judged.
 * @param {{ cssFiles: { file: string, text: string }[], tsxFiles: { file: string, text: string }[], tokens: Map<string, string> }} input
 * @returns {{ file: string, line: number, reason: string }[]}
 */
export function findSmallPhoneTextFields({ cssFiles, tsxFiles, tokens }) {
  const sized = collectFontSizeRules(cssFiles, tokens);
  const problems = [];
  for (const { file, text } of tsxFiles) {
    for (const el of findTextFieldElements(text)) {
      const report = (reason) => problems.push({ file, line: el.line, reason });
      if (el.inlineFont !== null) {
        const px = resolveFontPx(el.inlineFont, tokens);
        if (px !== null && px < MIN_INPUT_FONT_PX) report(`inline fontSize ${px}px`);
        continue;
      }
      if (el.usesUnknownClassSource) continue;
      const classes = textFieldClassNames(el.classText);
      const tailwind = tailwindPhoneFontSizes(el.classText, tokens);
      if (classes.length) {
        const css = phoneFontSizeOf({ classes, tag: el.tag, type: el.type }, sized);
        if (css.status === 'sized') {
          if (css.px < MIN_INPUT_FONT_PX) report(`${css.rule.selector} sets ${css.px}px (${css.rule.file}:${css.rule.line})`);
        } else if (css.status === 'none' && !tailwind.some((px) => px >= MIN_INPUT_FONT_PX)) {
          report(`classes ${classes.join(' ')} set no font size at phone width`);
        }
      } else if (tailwind.length && tailwind.every((px) => px < MIN_INPUT_FONT_PX)) {
        report(`Tailwind text size ${Math.max(...tailwind)}px`);
      }
    }
  }
  return problems;
}

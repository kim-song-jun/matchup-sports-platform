import { describe, expect, it } from 'vitest';
import { findGluedClassInterpolations } from '../../scripts/glued-class-interpolation.mjs';

const tokens = (source: string, customClasses: string[] = []) =>
  findGluedClassInterpolations(source, { customClasses: new Set(customClasses) }).map((hit) => hit.token);

describe('findGluedClassInterpolations', () => {
  it('flags a Tailwind class glued to the interpolation that follows it', () => {
    const source = 'const x = <div className={`flex md:justify-end${scopeClass ? ` ${scopeClass}` : \'\'}`} />;';
    expect(tokens(source)).toEqual(['md:justify-end']);
  });

  it('flags a glued class that is the first token of the template', () => {
    expect(tokens('const a = <i className={`truncate${on ? \' font-semibold\' : \'\'}`} />;')).toEqual(['truncate']);
  });

  it('flags a glued class inside a ternary branch of className', () => {
    const source = 'const a = <i className={open ? `p-4${x ? \' a\' : \'\'}` : "b"} />;';
    expect(tokens(source)).toEqual(['p-4']);
  });

  it('reports the line of the interpolation', () => {
    const source = ['const a = 1;', 'const b = <i className={`', '  flex p-4${x}', '`} />;'].join('\n');
    const [hit] = findGluedClassInterpolations(source);
    expect(hit).toEqual({ line: 3, token: 'p-4' });
  });

  it('passes when the class and the interpolation are separated by a space', () => {
    const source = 'const a = <div className={`flex md:justify-end ${scopeClass}`} />;';
    expect(tokens(source)).toEqual([]);
  });

  it('passes a dynamic suffix that is meant to continue the class name', () => {
    expect(tokens('const a = <li className={`tm-badge-${tone} p-4`} />;')).toEqual([]);
  });

  it('passes when the interpolation starts the template or follows another interpolation', () => {
    expect(tokens('const a = <i className={`${base}${extra}`} />;')).toEqual([]);
  });

  it('ignores templates that are not class lists', () => {
    const source = 'const href = `/admin/users/${id}`; const key = `row-${index}`; push(`/my/p-4${id}`);';
    expect(tokens(source)).toEqual([]);
  });

  it('ignores a class that hand-written CSS defines, because Tailwind does not generate it', () => {
    const source = 'const a = <i className={`tm-chip cursor-pointer${on ? \' tm-chip-active\' : \'\'}`} />;';
    expect(tokens(source, ['tm-chip'])).toEqual(['cursor-pointer']);
    expect(tokens(source, ['tm-chip', 'cursor-pointer'])).toEqual([]);
  });

  it('ignores a glued-looking class inside a comment or string literal', () => {
    const source = [
      '// className={`md:justify-end${x}`}',
      "const note = 'className={`p-4${x}`}';",
      'const a = <i className="p-4" />;',
    ].join('\n');
    expect(tokens(source)).toEqual([]);
  });

  it('finds a glued class in a template nested inside an interpolation', () => {
    const source = 'const a = <i className={`flex ${on ? `gap-2${size}` : \'\'}`} />;';
    expect(tokens(source)).toEqual(['gap-2']);
  });
});

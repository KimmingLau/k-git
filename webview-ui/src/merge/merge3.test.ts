import { describe, expect, it } from 'vitest';
import { diff3, initialResult, joinLines, splitLines } from './merge3';

/** 三方比较后，返回每处改动的类型和两边的内容，方便断言 */
function compare(base: string, ours: string, theirs: string) {
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);
  return diff3(base, ours, theirs).map(region => ({
    kind: region.kind,
    ours: joinLines(oursLines.slice(region.oursStart, region.oursEnd)),
    theirs: joinLines(theirsLines.slice(region.theirsStart, region.theirsEnd)),
  }));
}

/** 合并的起点文本 */
function merged(base: string, ours: string, theirs: string): string {
  return initialResult(base, ours, theirs, diff3(base, ours, theirs)).content;
}

const base = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';

describe('splitLines', () => {
  it('每一行带着自己的换行符，拼回去和原文一样', () => {
    expect(splitLines('a\nb\n')).toEqual(['a\n', 'b\n']);
    expect(splitLines('a\nb')).toEqual(['a\n', 'b']);
    expect(splitLines('a\n\nb\n')).toEqual(['a\n', '\n', 'b\n']);
    expect(splitLines('')).toEqual([]);
  });
});

describe('diff3', () => {
  it('三方内容一样时没有改动', () => {
    expect(diff3(base, base, base)).toEqual([]);
  });

  it('只有我方改了', () => {
    expect(compare(base, base.replace('two', 'TWO'), base)).toEqual([{ kind: 'ours', ours: 'TWO\n', theirs: 'two\n' }]);
  });

  it('只有对方改了', () => {
    expect(compare(base, base, base.replace('six', 'SIX'))).toEqual([{ kind: 'theirs', ours: 'six\n', theirs: 'SIX\n' }]);
  });

  it('两边改了不同的地方，各算各的，不冲突', () => {
    const regions = compare(base, base.replace('two', 'TWO'), base.replace('six', 'SIX'));
    expect(regions.map(region => region.kind)).toEqual(['ours', 'theirs']);
  });

  it('两边把同一行改成一样的内容，不冲突', () => {
    const changed = base.replace('four', 'FOUR');
    expect(compare(base, changed, changed)).toEqual([{ kind: 'both', ours: 'FOUR\n', theirs: 'FOUR\n' }]);
  });

  it('两边把同一行改成不同的内容，是冲突', () => {
    expect(compare(base, base.replace('four', 'ours'), base.replace('four', 'theirs')))
      .toEqual([{ kind: 'conflict', ours: 'ours\n', theirs: 'theirs\n' }]);
  });

  it('一边删除、另一边修改同一行，是冲突', () => {
    expect(compare(base, base.replace('four\n', ''), base.replace('four', 'theirs')))
      .toEqual([{ kind: 'conflict', ours: '', theirs: 'theirs\n' }]);
  });

  it('两边在同一个位置插入不同的内容，是冲突', () => {
    expect(compare(base, base.replace('three\n', 'three\nours\n'), base.replace('three\n', 'three\ntheirs\n')))
      .toEqual([{ kind: 'conflict', ours: 'ours\n', theirs: 'theirs\n' }]);
  });

  it('改动紧挨着（中间没有相同的行）也算冲突', () => {
    const regions = compare(base, base.replace('three', 'THREE'), base.replace('four', 'FOUR'));
    expect(regions).toEqual([{ kind: 'conflict', ours: 'THREE\nfour\n', theirs: 'three\nFOUR\n' }]);
  });

  it('没有共同祖先（两边都新增了这个文件）时整个文件是一处冲突', () => {
    expect(compare('', 'ours\n', 'theirs\n')).toEqual([{ kind: 'conflict', ours: 'ours\n', theirs: 'theirs\n' }]);
  });

  it('一边只是去掉了文件末尾的换行符，也算一处改动', () => {
    expect(compare('a\nb\n', 'a\nb', 'a\nb\n')).toEqual([{ kind: 'ours', ours: 'b', theirs: 'b\n' }]);
  });

  it('前面有增删行时，后面改动的行号仍然对得上', () => {
    const ours = `zero\n${base}`.replace('six', 'ours');
    const theirs = base.replace('two\n', '').replace('six', 'theirs');
    expect(compare(base, ours, theirs)).toEqual([
      { kind: 'ours', ours: 'zero\n', theirs: '' },
      { kind: 'theirs', ours: 'two\n', theirs: '' },
      { kind: 'conflict', ours: 'ours\n', theirs: 'theirs\n' },
    ]);
  });
});

describe('initialResult', () => {
  it('没有冲突的改动都应用上', () => {
    expect(merged(base, base.replace('two', 'TWO'), base.replace('six', 'SIX')))
      .toBe('one\nTWO\nthree\nfour\nfive\nSIX\nseven\n');
  });

  it('冲突的地方先保持共同祖先的内容', () => {
    const ours = base.replace('two', 'TWO').replace('four', 'ours');
    const theirs = base.replace('four', 'theirs').replace('six', 'SIX');
    expect(merged(base, ours, theirs)).toBe('one\nTWO\nthree\nfour\nfive\nSIX\nseven\n');
  });

  it('记下每处改动在结果里占的字符范围', () => {
    const ours = base.replace('two', 'TWO!').replace('four', 'ours');
    const theirs = base.replace('four', 'theirs');
    const regions = diff3(base, ours, theirs);
    const result = initialResult(base, ours, theirs, regions);
    expect(result.ranges.map(range => result.content.slice(range.from, range.to))).toEqual(['TWO!\n', 'four\n']);
  });

  it('空行不会丢', () => {
    const text = 'a\n\nb\n\n\nc\n';
    expect(merged(text, text.replace('b', 'B'), text.replace('c', 'C'))).toBe('a\n\nB\n\n\nC\n');
  });
});

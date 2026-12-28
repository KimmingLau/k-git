import { describe, expect, it, vi } from 'vitest';
import manifest from '../package.json';

const properties: Record<string, { default: unknown }> = manifest.contributes.configuration.properties;

vi.mock('vscode', () => ({
  workspace: {
    // 和编辑器一样：按“前缀.名字”查 package.json 里声明的默认值，没声明过就用调用方给的值
    getConfiguration: (section: string) => ({
      get: (key: string, fallback: unknown) => properties[`${section}.${key}`]?.default ?? fallback,
    }),
  },
}));

import { VscodeHost } from '../src/vscode/VscodeHost';

describe('设置项', () => {
  it('设置界面的分类名取自键的前缀，必须显示为 K-Git', () => {
    expect(Object.keys(properties).filter(key => !key.startsWith('K-Git.'))).toEqual([]);
  });

  it('代码读的前缀和 package.json 声明的一致，界面风格默认是圆润', () => {
    const host = new VscodeHost({} as never, {} as never);
    expect(host.setting('uiStyle', 'not declared')).toBe('rounded');
    expect(host.setting('maxLogEntries', -1)).toBe(1000);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { showInformationMessage, executeCommand } = vi.hoisted(() => ({
  showInformationMessage: vi.fn(),
  executeCommand: vi.fn(async () => undefined),
}));
vi.mock('vscode', () => ({
  env: { appName: 'Visual Studio Code' },
  window: { showInformationMessage },
  commands: { executeCommand, getCommands: async () => [] },
  extensions: { all: [] },
}));

import { replaceSourceControl } from '../src/vscode/replaceSourceControl';

/** 用内存顶替编辑器的全局存储 */
function memoryState() {
  const values = new Map<string, unknown>();
  return {
    get: (key: string) => values.get(key),
    update: async (key: string, value: unknown) => { values.set(key, value); },
    keys: () => [...values.keys()],
  } as never;
}

describe('首次启动时移动源代码管理', () => {
  const reveal = vi.fn(async () => undefined);
  beforeEach(() => {
    showInformationMessage.mockReset();
    executeCommand.mockClear();
    reveal.mockClear();
  });

  it('用户同意才移动', async () => {
    showInformationMessage.mockResolvedValueOnce('Move');
    await replaceSourceControl(memoryState(), reveal);
    expect(executeCommand).toHaveBeenCalledWith('vscode.moveViews', expect.anything());
    expect(reveal).toHaveBeenCalledOnce();
  });

  it.each(['No Thanks', undefined])('用户回答 %s 时什么都不动，以后也不再问', async answer => {
    const state = memoryState();
    showInformationMessage.mockResolvedValue(answer);
    await replaceSourceControl(state, reveal);
    await replaceSourceControl(state, reveal);
    expect(executeCommand).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    expect(showInformationMessage).toHaveBeenCalledOnce();
  });

  it('还没回答就关掉窗口，下次启动再问', async () => {
    const state = memoryState();
    showInformationMessage.mockReturnValue(new Promise(() => undefined));
    void replaceSourceControl(state, reveal);
    void replaceSourceControl(state, reveal);
    await Promise.resolve();
    expect(showInformationMessage).toHaveBeenCalledTimes(2);
    expect(executeCommand).not.toHaveBeenCalled();
  });
});

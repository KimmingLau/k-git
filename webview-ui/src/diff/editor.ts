import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { getChunks, MergeView, unifiedMergeView } from '@codemirror/merge';
import { Annotation, Compartment, EditorSelection, EditorState, Extension, StateEffect, StateField, Text } from '@codemirror/state';
import { drawSelection, EditorView, gutter, GutterMarker, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { ChunkSelection, DiffLanding } from '../shared/types';
import { adjacentChunkStart, applySelection, ChunkInfo, describeChunks, toText } from './chunks';
import { loadLanguage, syntaxColors } from './languages';
import { diffConfig } from './lineFirstDiff';
import { setUpSplitPanes } from './splitPanes';

export interface DiffViewOptions {
  parent: HTMLElement;
  path: string;
  original: string;
  modified: string;
  layout: 'split' | 'unified';
  /** 文件只存在于一边（新增或删除）：整个文件都是改动，不标具体的字，也没有可以撤销回去的内容 */
  singleSide: boolean;
  /** 左右对比时左侧占的宽度比例，0 到 1 */
  splitRatio: number;
  /** 右侧能否编辑 */
  editable: boolean;
  /** 代码块勾选情况；undefined 表示不显示勾选框 */
  selection?: ChunkSelection;
  /** 是否把没有改动的大段代码折叠起来 */
  collapseUnchanged: boolean;
  labels: { include: string; revert: string };
  /** 用户改了右侧内容 */
  onEdit: (content: string) => void;
  /** 用户勾选或取消了代码块，或者勾选了一部分之后内容又变了 */
  onSelectionChange: (excluded: string[], total: number, partialContent: string, basedOn: string) => void;
  /** 改动块的数量或当前所在的块变了，用来更新工具栏上的计数 */
  onPositionChange: (current: number, total: number) => void;
  /** 用户拖动了左右两侧中间的分割线 */
  onSplitRatioChange: (ratio: number) => void;
}

export interface DiffView {
  destroy: () => void;
  /** 跳到上一处或下一处改动；已经到头时不动，返回 false */
  move: (direction: 'prev' | 'next') => boolean;
  /** 停在第一处或最后一处改动 */
  land: (landing: DiffLanding) => void;
  /** 从外部更新勾选情况（例如在提交面板里勾了整个文件） */
  setSelection: (selection: ChunkSelection) => void;
  /** 文件在磁盘上变了，把右侧内容换成新的 */
  setModified: (content: string) => void;
  modified: () => string;
}

/** 标记一次内容替换来自外部同步，不是用户在编辑 */
const externalChange = Annotation.define<boolean>();
const setSelectionEffect = StateEffect.define<ChunkSelection>();

const selectionField = StateField.define<ChunkSelection | undefined>({
  create: () => undefined,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setSelectionEffect)) return effect.value;
    }
    return value;
  },
});

/** 一个块是否不提交：整个文件没勾选时所有块都不提交 */
function isExcluded(selection: ChunkSelection, key: string): boolean {
  return selection.state === 'none' || (selection.state === 'partial' && selection.excluded.includes(key));
}

/** 改动块旁边的勾选框 */
class CheckMarker extends GutterMarker {
  constructor(private readonly checked: boolean, private readonly label: string) {
    super();
  }

  eq(other: CheckMarker): boolean {
    return other.checked === this.checked;
  }

  toDOM(): HTMLElement {
    const element = document.createElement('span');
    element.className = `kg-check${this.checked ? ' is-checked' : ''}`;
    element.title = this.label;
    element.setAttribute('role', 'checkbox');
    element.setAttribute('aria-checked', String(this.checked));
    return element;
  }
}

export const baseTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--vscode-editor-foreground)', backgroundColor: 'var(--vscode-editor-background)' },
  '.cm-scroller': {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: 'var(--vscode-editor-font-size, 13px)',
    lineHeight: '1.55',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--vscode-editor-background)',
    color: 'var(--vscode-editorLineNumber-foreground)',
    border: 'none',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: 'var(--vscode-editorCursor-foreground, currentColor)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    background: 'var(--vscode-editor-selectionBackground, rgba(120, 160, 255, 0.3))',
  },
});

export function createDiffView(options: DiffViewOptions): DiffView {
  const originalText = toText(options.original);
  const language = new Compartment();
  /** 每个状态对应的改动块信息，避免重复计算 */
  const infoCache = new WeakMap<readonly unknown[], ChunkInfo[]>();

  const chunkInfos = (state: EditorState): ChunkInfo[] => {
    const chunks = getChunks(state)?.chunks ?? [];
    let infos = infoCache.get(chunks);
    if (!infos) {
      infos = describeChunks(originalText, state.doc, chunks);
      infoCache.set(chunks, infos);
    }
    return infos;
  };

  /** 勾选框放在块的第一行；纯删除的块在右侧没有行，放在删除位置的那一行 */
  const markerLine = (doc: Text, info: ChunkInfo) => doc.line(Math.min(info.modifiedStart, doc.lines)).from;

  const reportSelection = (view: EditorView, selection: ChunkSelection) => {
    const infos = chunkInfos(view.state);
    const excluded = infos.filter(info => isExcluded(selection, info.key)).map(info => info.key);
    const partialContent = applySelection(originalText, view.state.doc, infos, key => excluded.includes(key));
    options.onSelectionChange(excluded, infos.length, partialContent, view.state.doc.toString());
  };

  const toggleChunk = (view: EditorView, lineFrom: number): boolean => {
    const selection = view.state.field(selectionField);
    if (!selection) return false;
    const infos = chunkInfos(view.state);
    const target = infos.find(info => markerLine(view.state.doc, info) === lineFrom);
    if (!target) return false;
    const excluded = infos
      .filter(info => (info === target ? !isExcluded(selection, info.key) : isExcluded(selection, info.key)))
      .map(info => info.key);
    const state = excluded.length === 0 ? 'all' : excluded.length === infos.length ? 'none' : 'partial';
    const next: ChunkSelection = { state, excluded };
    view.dispatch({ effects: setSelectionEffect.of(next) });
    reportSelection(view, next);
    return true;
  };

  const chunkGutter = gutter({
    class: 'kg-chunk-gutter',
    lineMarker(view, line) {
      const selection = view.state.field(selectionField);
      if (!selection) return null;
      const info = chunkInfos(view.state).find(candidate => markerLine(view.state.doc, candidate) === line.from);
      return info ? new CheckMarker(!isExcluded(selection, info.key), options.labels.include) : null;
    },
    lineMarkerChange: update => update.docChanged
      || update.startState.field(selectionField) !== update.state.field(selectionField)
      || getChunks(update.startState)?.chunks !== getChunks(update.state)?.chunks,
    initialSpacer: () => new CheckMarker(false, ''),
    domEventHandlers: {
      mousedown: (view, line) => toggleChunk(view, line.from),
    },
  });

  const currentChunk = (state: EditorState): number => {
    const head = state.selection.main.head;
    const infos = chunkInfos(state);
    const position = infos.findIndex(info => info.chunk.toB >= head);
    return infos.length === 0 ? 0 : (position < 0 ? infos.length : position + 1);
  };

  const listener = EditorView.updateListener.of(update => {
    const chunksChanged = getChunks(update.startState)?.chunks !== getChunks(update.state)?.chunks;
    if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(externalChange))) {
      options.onEdit(update.state.doc.toString());
    }
    if (chunksChanged || update.selectionSet) {
      options.onPositionChange(currentChunk(update.state), chunkInfos(update.state).length);
    }
    // 只勾选了一部分之后内容又变了：把最新的"部分内容"重新报上去，否则提交时会用到过期的内容
    const selection = update.state.field(selectionField);
    if (chunksChanged && update.docChanged && selection?.state === 'partial') {
      reportSelection(update.view, selection);
    }
  });

  const shared: Extension = [
    lineNumbers(), highlightSpecialChars(), drawSelection(), baseTheme, syntaxColors(), language.of([]),
  ];
  const readOnly: Extension = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
  const editing: Extension = options.editable
    ? [history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab])]
    : readOnly;
  const modifiedExtensions: Extension = [
    shared, editing, selectionField.init(() => options.selection), options.selection ? chunkGutter : [], listener,
  ];
  const collapse = options.collapseUnchanged ? { margin: 3, minSize: 8 } : undefined;

  const revertButton = () => {
    const button = document.createElement('button');
    button.className = 'kg-revert-chunk codicon codicon-discard';
    button.title = options.labels.revert;
    return button;
  };

  let mergeView: MergeView | undefined;
  let cleanUpSplitPanes: (() => void) | undefined;
  let view: EditorView;
  let editors: EditorView[];
  if (options.layout === 'split') {
    mergeView = new MergeView({
      parent: options.parent,
      a: { doc: originalText, extensions: [shared, readOnly] },
      b: { doc: toText(options.modified), extensions: modifiedExtensions },
      revertControls: options.editable ? 'a-to-b' : undefined,
      renderRevertControl: revertButton,
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: collapse,
      diffConfig,
    });
    cleanUpSplitPanes = setUpSplitPanes(mergeView, options.parent, options.splitRatio, options.onSplitRatioChange);
    view = mergeView.b;
    editors = [mergeView.a, mergeView.b];
  } else {
    view = new EditorView({
      parent: options.parent,
      doc: toText(options.modified),
      extensions: [
        modifiedExtensions,
        unifiedMergeView({
          original: originalText,
          highlightChanges: !options.singleSide,
          gutter: true,
          collapseUnchanged: collapse,
          diffConfig,
          // 只保留"撤销这块改动"；"接受"在这里没有意义，渲染成一个不可见的占位
          mergeControls: options.editable && !options.singleSide
            ? (type, action) => {
                const button = type === 'reject' ? revertButton() : document.createElement('span');
                button.onmousedown = action;
                return button;
              }
            : false,
        }),
      ],
    });
    editors = [view];
  }

  void loadLanguage(options.path).then(extension => {
    for (const editor of editors) editor.dispatch({ effects: language.reconfigure(extension) });
  });
  options.onPositionChange(currentChunk(view.state), chunkInfos(view.state).length);

  /** 把光标放到一处改动的开头，并滚动到能看见它 */
  const goTo = (start: number) => {
    view.dispatch({ selection: EditorSelection.cursor(start), effects: EditorView.scrollIntoView(start, { y: 'center' }) });
    view.focus();
  };

  return {
    destroy: () => {
      cleanUpSplitPanes?.();
      (mergeView ?? view).destroy();
    },
    move: direction => {
      const chunks = getChunks(view.state)?.chunks ?? [];
      const start = adjacentChunkStart(chunks, view.state.selection.main.head, view.state.doc.length, direction);
      if (start === undefined) return false;
      goTo(start);
      return true;
    },
    land: landing => {
      const chunks = getChunks(view.state)?.chunks ?? [];
      const target = landing === 'first' ? chunks[0] : chunks[chunks.length - 1];
      if (target) goTo(Math.min(target.fromB, view.state.doc.length));
    },
    setSelection: selection => view.dispatch({ effects: setSelectionEffect.of(selection) }),
    setModified: content => view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: toText(content) },
      annotations: externalChange.of(true),
    }),
    modified: () => view.state.doc.toString(),
  };
}

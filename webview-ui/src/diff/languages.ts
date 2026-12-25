import { HighlightStyle, StreamLanguage, StreamParser, syntaxHighlighting } from '@codemirror/language';
import { Extension } from '@codemirror/state';
import { tags } from '@lezer/highlight';

type Loader = () => Promise<Extension>;

const javascript = (options: { typescript?: boolean; jsx?: boolean }): Loader =>
  () => import('@codemirror/lang-javascript').then(module => module.javascript(options));

/** 老式语法定义（只做着色）的加载方式 */
function legacy<T>(load: () => Promise<T>, pick: (module: T) => StreamParser<unknown>): Loader {
  return () => load().then(module => StreamLanguage.define(pick(module)));
}

const cpp: Loader = () => import('@codemirror/lang-cpp').then(module => module.cpp());
const html: Loader = () => import('@codemirror/lang-html').then(module => module.html());
const css: Loader = () => import('@codemirror/lang-css').then(module => module.css());
const xml: Loader = () => import('@codemirror/lang-xml').then(module => module.xml());
const yaml: Loader = () => import('@codemirror/lang-yaml').then(module => module.yaml());
const shell = legacy(() => import('@codemirror/legacy-modes/mode/shell'), module => module.shell);
const properties = legacy(() => import('@codemirror/legacy-modes/mode/properties'), module => module.properties);

/** 文件扩展名 → 语法高亮。用到时才加载，打开 diff 不会被拖慢 */
const BY_EXTENSION: Record<string, Loader> = {
  ts: javascript({ typescript: true }), mts: javascript({ typescript: true }), cts: javascript({ typescript: true }),
  tsx: javascript({ typescript: true, jsx: true }),
  js: javascript({}), mjs: javascript({}), cjs: javascript({}), jsx: javascript({ jsx: true }),
  java: () => import('@codemirror/lang-java').then(module => module.java()),
  py: () => import('@codemirror/lang-python').then(module => module.python()),
  json: () => import('@codemirror/lang-json').then(module => module.json()),
  html, htm: html, vue: html,
  css, scss: css, less: css,
  md: () => import('@codemirror/lang-markdown').then(module => module.markdown()),
  xml, svg: xml, xsd: xml, iml: xml,
  sql: () => import('@codemirror/lang-sql').then(module => module.sql()),
  yaml, yml: yaml,
  go: () => import('@codemirror/lang-go').then(module => module.go()),
  rs: () => import('@codemirror/lang-rust').then(module => module.rust()),
  c: cpp, h: cpp, cc: cpp, cpp, hpp: cpp,
  php: () => import('@codemirror/lang-php').then(module => module.php()),
  sh: shell, bash: shell, zsh: shell,
  properties, ini: properties, conf: properties, env: properties,
  kt: legacy(() => import('@codemirror/legacy-modes/mode/clike'), module => module.kotlin),
  scala: legacy(() => import('@codemirror/legacy-modes/mode/clike'), module => module.scala),
  cs: legacy(() => import('@codemirror/legacy-modes/mode/clike'), module => module.csharp),
  groovy: legacy(() => import('@codemirror/legacy-modes/mode/groovy'), module => module.groovy),
  gradle: legacy(() => import('@codemirror/legacy-modes/mode/groovy'), module => module.groovy),
  rb: legacy(() => import('@codemirror/legacy-modes/mode/ruby'), module => module.ruby),
  lua: legacy(() => import('@codemirror/legacy-modes/mode/lua'), module => module.lua),
  swift: legacy(() => import('@codemirror/legacy-modes/mode/swift'), module => module.swift),
  toml: legacy(() => import('@codemirror/legacy-modes/mode/toml'), module => module.toml),
  ps1: legacy(() => import('@codemirror/legacy-modes/mode/powershell'), module => module.powerShell),
  dockerfile: legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), module => module.dockerFile),
};

/** 按文件名加载语法高亮；不认识的类型返回空（只显示纯文本） */
export async function loadLanguage(filePath: string): Promise<Extension> {
  const name = filePath.slice(filePath.lastIndexOf('/') + 1).toLowerCase();
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  const loader = BY_EXTENSION[extension] ?? (name === 'pom.xml' ? xml : undefined);
  if (!loader) return [];
  try {
    return await loader();
  } catch {
    return [];
  }
}

/** 一套代码配色：深色和浅色各一份，接近 VSCode 默认主题 */
function palette(dark: boolean): Extension {
  const color = dark
    ? { keyword: '#569cd6', control: '#c586c0', string: '#ce9178', number: '#b5cea8', comment: '#6a9955',
        type: '#4ec9b0', call: '#dcdcaa', variable: '#9cdcfe', tag: '#569cd6', attribute: '#9cdcfe', regexp: '#d16969', meta: '#808080' }
    : { keyword: '#0000ff', control: '#af00db', string: '#a31515', number: '#098658', comment: '#008000',
        type: '#267f99', call: '#795e26', variable: '#001080', tag: '#800000', attribute: '#e50000', regexp: '#811f3f', meta: '#808080' };
  return syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.definitionKeyword, tags.operatorKeyword, tags.bool, tags.null, tags.self], color: color.keyword },
    { tag: [tags.controlKeyword, tags.moduleKeyword], color: color.control },
    { tag: [tags.string, tags.special(tags.string), tags.character], color: color.string },
    { tag: [tags.number, tags.unit], color: color.number },
    { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: color.comment, fontStyle: 'italic' },
    { tag: [tags.typeName, tags.className, tags.namespace], color: color.type },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], color: color.call },
    { tag: [tags.propertyName, tags.definition(tags.variableName), tags.labelName], color: color.variable },
    { tag: [tags.tagName, tags.angleBracket], color: color.tag },
    { tag: tags.attributeName, color: color.attribute },
    { tag: [tags.regexp, tags.escape], color: color.regexp },
    { tag: [tags.meta, tags.processingInstruction, tags.annotation], color: color.meta },
    { tag: tags.heading, color: color.keyword, fontWeight: 'bold' },
    { tag: tags.link, color: color.string, textDecoration: 'underline' },
    { tag: tags.strong, fontWeight: 'bold' },
    { tag: tags.emphasis, fontStyle: 'italic' },
  ]));
}

/** 根据编辑器背景色的明暗选配色（VSCode 不会把主题的代码配色传给页面，只能自己配） */
export function syntaxColors(): Extension {
  const background = getComputedStyle(document.body).getPropertyValue('--vscode-editor-background').trim();
  const channels = background.match(/[0-9a-f]{2}/gi)?.slice(0, 3).map(hex => parseInt(hex, 16)) ?? [30, 30, 30];
  const brightness = (channels[0] * 299 + channels[1] * 587 + channels[2] * 114) / 1000;
  return palette(brightness < 128);
}

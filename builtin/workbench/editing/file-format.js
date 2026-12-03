export const fileFormatChoices = {
  eol: [['lf', 'LF'], ['crlf', 'CRLF'], ['cr', 'CR']],
  encoding: [['utf8', 'UTF-8'], ['utf8bom', 'UTF-8 BOM'], ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'], ['gbk', 'GBK']],
  indent: [['tabs', 'indent_tabs'], ['2', 'indent_2'], ['4', 'indent_4'], ['8', 'indent_8']],
};

export function fileFormatOf(text) {
  let eol = '';
  for (const match of text.matchAll(/\r\n?|\n/g)) {
    const next = match[0] === '\r\n' ? 'crlf' : match[0] === '\r' ? 'cr' : 'lf';
    if (eol && eol !== next) { eol = 'mixed'; break; }
    eol = next;
  }
  let count = 0, width = 4, hasSpaces = false;
  for (const match of text.matchAll(/(?:^|[\r\n])([ \t]+)(?=[^ \t\r\n])/g)) {
    const indent = match[1];
    if (/^\t/.test(indent)) return { eol: eol || 'lf', indent: 'tabs' };
    if (indent.length > 1) { width = hasSpaces ? Math.min(width, indent.length) : indent.length; hasSpaces = true; }
    if (++count === 128) break;
  }
  return { eol: eol || 'lf', indent: [2, 4, 8].includes(width) ? String(width) : '4' };
}

/** Keep the editor's GBK interpretation when rereading the same text buffer. */
export async function readTextFile(api, path, encoding, signal) {
  const file = await (encoding === 'gbk' && api.openEncodedFile ? api.openEncodedFile(path, 'gbk', signal) : api.read(path, signal));
  if (file.large) throw new Error('WORKBENCH_FILE_SIZE');
  return file;
}

import iconv from 'iconv-lite'
import { z } from 'zod'

export type FileEncoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be' | 'gbk'
export const encodingSchema: z.ZodType<FileEncoding> = z.enum(['utf8', 'utf8bom', 'utf16le', 'utf16be', 'gbk'])

export function signature(encoding: FileEncoding): Buffer {
  if (encoding === 'utf8bom') return Buffer.from([0xef, 0xbb, 0xbf])
  if (encoding === 'utf16le') return Buffer.from([0xff, 0xfe])
  if (encoding === 'utf16be') return Buffer.from([0xfe, 0xff])
  return Buffer.alloc(0)
}

function validText(text: string, encoding: FileEncoding): string {
  if (text.includes('\0') || encoding === 'gbk' && /[\x01-\x08\x0e-\x1f\x7f\ufffd]/.test(text)) throw new Error('WORKBENCH_NOT_TEXT')
  return text
}

export function textDecoder(encoding: FileEncoding): (bytes?: Uint8Array) => string {
  if (encoding === 'gbk') {
    const decoder = iconv.getDecoder('gbk')
    return bytes => validText(bytes ? decoder.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)) : decoder.end() ?? '', encoding)
  }
  const decoder = new TextDecoder(encoding === 'utf16le' ? 'utf-16le' : encoding === 'utf16be' ? 'utf-16be' : 'utf8', { fatal: true, ignoreBOM: true })
  return bytes => {
    try { return validText(decoder.decode(bytes, { stream: bytes !== undefined }), encoding) }
    catch (cause) { throw new Error('WORKBENCH_NOT_TEXT', { cause }) }
  }
}

export function detectEncoding(bytes: Uint8Array, complete = true): FileEncoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf16be'
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf8bom'
  const utf8 = textDecoder('utf8')
  try { utf8(bytes); if (complete) utf8(); return 'utf8' }
  catch (error) {
    const gbk = textDecoder('gbk')
    try { gbk(bytes); if (complete) gbk(); return 'gbk' }
    catch { throw error }
  }
}

export function decodeFile(bytes: Uint8Array, encoding: FileEncoding = detectEncoding(bytes), first = true): { text: string; encoding: FileEncoding } {
  const decoder = textDecoder(encoding)
  const offset = first && (encoding === 'utf16be' || encoding === 'utf16le') ? signature(encoding).length : 0
  return { text: decoder(bytes.subarray(offset)) + decoder(), encoding }
}

export function encodeFile(text: string, encoding: FileEncoding, includeSignature = true): Buffer {
  if (/[\uD800-\uDFFF]/u.test(text)) throw new Error('WORKBENCH_NOT_TEXT')
  if (encoding === 'gbk') {
    const bytes = iconv.encode(text, 'gbk')
    if (iconv.decode(bytes, 'gbk') !== text) throw new Error('WORKBENCH_ENCODING_LOSS')
    return bytes
  }
  const value = includeSignature && encoding !== 'utf8' ? '\ufeff' + text : text
  if (encoding === 'utf8' || encoding === 'utf8bom') return Buffer.from(value)
  const bytes = Buffer.from(value, 'utf16le')
  return encoding === 'utf16be' ? bytes.swap16() : bytes
}

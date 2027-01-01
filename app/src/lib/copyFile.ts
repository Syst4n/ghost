/** Copy a file from a chat, as the file itself: it pastes into a folder, a mail or another app (Owner, 31 Dec 2026). */
import { fileKind } from './files'
import { hub } from './hub'

type Copied = { name: string; url: string; mime?: string }

const HERE = /^(https?:)?\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i

/** The hub's address of a file on this computer, or null for one from elsewhere or seen from another device. */
export function onThisComputer(url: string, page = typeof location === 'undefined' ? '' : location.href): string | null {
  const full = /^https?:/i.test(url) ? url : /^\/api\//.test(url) ? new URL(url, page).href : ''
  return HERE.test(full) && /\/api\/(upload\/|file\?)/.test(full) ? full : null
}

/** Resolves with what to say; throws an Error whose message can be shown. */
export async function copyFile(file: Copied): Promise<string> {
  const here = onThisComputer(file.url)
  const picture = fileKind(file.name, file.mime) === 'image'
  if (here && !hub.demo) {
    try {
      await hub.rest('/api/file/copy', { url: here })
      return picture ? 'Picture copied' : 'File copied'
    } catch (e) {
      if (!picture) throw new Error((e as Error).message || 'Could not copy this file.')
    }
  }
  if (picture && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(file.url) })])
      return 'Picture copied'
    } catch { throw new Error('Could not copy this picture.') }
  }
  throw new Error('A browser can only copy files on the computer that runs Ghost Bot. Use Download here.')
}

async function asPng(url: string): Promise<Blob> {
  const blob = await fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('gone'))))
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'))
}

/** On a card or picture: what a right-click there copies (fileUnder). */
export const copyTag = (file: { name: string; url: string; mime?: string }) => ({ 'data-file-url': file.url, 'data-file-name': file.name, 'data-file-mime': file.mime ?? '' })

export function fileUnder(target: EventTarget | null): Copied | null {
  const at = target instanceof Element ? target.closest<HTMLElement>('[data-file-url]') : null
  return at ? { url: at.dataset.fileUrl!, name: at.dataset.fileName ?? '', mime: at.dataset.fileMime || undefined } : null
}

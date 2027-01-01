/** Where a file opens on the iPhone: the in-app viewer when it can show it, else the in-app Safari sheet. */
import { Alert, Platform, Share, TurboModuleRegistry } from 'react-native'
import { File, Paths } from 'expo-file-system'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import { hub } from '../lib/hub'
import { extOf, fileKind } from '@shared/lib/files'
import { isTable } from '@shared/lib/tables'
import { openLink } from './Links'
import { isPageApp, pageViewUrl } from '@shared/lib/page'

const TEXT_EXT = /^(md|txt|log|json)$/
const PAGE_EXT = /^(html?|pdf)$/
const PREVIEWS_IN_SAFARI = /^(docx?|xlsx?|pptx?|rtf|pages|numbers|key|csv|txt|mp3|m4a|wav|mp4|mov)$/

/** Web pages and PDFs show inside the app when the build has the web view (the next Mac build); before that, Safari. */
export const hasWebView = Platform.OS === 'ios' && TurboModuleRegistry.get('RNCWebViewModule') != null

export function viewsInApp(name: string, mime = ''): boolean {
  return fileKind(name, mime) === 'image' || TEXT_EXT.test(extOf(name)) || isTable(name) || (hasWebView && (PAGE_EXT.test(extOf(name)) || isPageApp(name)))
}

const DEMO_NOTE = 'This file lives on a PC. Pair the app with your PC (Settings, then Pair with your PC) and files open right here.'

/** Download: copy the file to the phone, then the share sheet offers Save to Files, Save Image, AirDrop and apps. */
export async function saveFile(file: { url: string; name: string }) {
  if (hub.demo && !/^(https?|file):/i.test(file.url)) {
    Alert.alert('Demo data on this phone', DEMO_NOTE)
    return
  }
  try {
    const name = file.name.replace(/[\\/:*?"<>|]+/g, '-') || 'file'
    let local = file.url
    if (/^https?:/i.test(file.url)) {
      const dest = new File(Paths.cache, name)
      if (dest.exists) dest.delete()
      local = (await File.downloadFileAsync(file.url, dest)).uri
    }
    await Share.share({ url: local, title: name })
  } catch (e) {
    Alert.alert('Could not download', (e as Error).message)
  }
}

/** Copy a picture to the iPhone's clipboard. Other files go to the share sheet, whose own Copy takes the file: the app's
 *  clipboard library only takes text and pictures. True when it was copied here. */
export async function copyFile(file: { url: string; name: string; mime?: string }): Promise<boolean> {
  if (fileKind(file.name, file.mime) !== 'image' || (hub.demo && !/^(https?|file):/i.test(file.url))) {
    await saveFile(file)
    return false
  }
  const local = /^https?:/i.test(file.url) ? await File.downloadFileAsync(file.url, new File(Paths.cache, `copy-${Date.now()}`)) : new File(file.url)
  try {
    await Clipboard.setImageAsync(await local.base64())
    return true
  } finally {
    if (/^https?:/i.test(file.url)) local.delete()
  }
}

/** `list` and `at`: several pictures, swiped through in the viewer. */
export function openFile(file: { url: string; name: string; mime?: string; list?: string[]; at?: number }) {
  // Demo data has no PC behind it, so its files have nothing to open. Say so instead of doing nothing.
  if (hub.demo && !/^(https?|file|blob|data):/i.test(file.url)) {
    Alert.alert('Demo data on this phone', DEMO_NOTE)
    return
  }
  // A React page without the web view in this build: Safari draws it from the page address.
  if (isPageApp(file.name) && !hasWebView) return openLink(pageViewUrl(file.url))
  // Zip files and other kinds no viewer can show go to the share sheet (Save to Files, AirDrop, apps), 24 Nov 2026.
  // Office files and the rest still open in the Safari sheet, which previews them.
  if (!viewsInApp(file.name, file.mime) && fileKind(file.name, file.mime) === 'file' && !PREVIEWS_IN_SAFARI.test(extOf(file.name))) return void saveFile(file)
  if (!viewsInApp(file.name, file.mime)) return openLink(file.url)
  const params: Record<string, string> = { url: file.url, name: file.name, mime: file.mime ?? '' }
  if (file.list && file.list.length > 1) Object.assign(params, { list: JSON.stringify(file.list), at: String(file.at ?? 0) })
  router.push({ pathname: '/viewer', params })
}

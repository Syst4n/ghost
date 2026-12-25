/**
 * The small live picture of a bot's browser in the chat, for the Mac and the iPhone (KHA-151). It used to be a new
 * screenshot every two seconds; now it is the same live stream as the full view, in small pictures.
 * No package imports: the iPhone app uses this file directly.
 */
import { TakeoverLink } from './takeover'

const AGAIN_MS = 3000

export interface SmallPicture { uri: string; n?: number }

export interface SmallView {
  /** This picture is on screen: the hub may send more. */
  seen: (n?: number) => void
  stop: () => void
}

/** Streams small pictures from `url` until stop(). The bot opens and closes its browser between steps, so a closed
 *  stream looks again every few seconds. */
export function openSmallView(url: string, show: (picture: SmallPicture) => void): SmallView {
  let link: TakeoverLink | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const connect = () => {
    link = new TakeoverLink(url, {
      message: (m) => { if (!stopped && m.type === 'frame') show({ uri: `data:image/jpeg;base64,${m.data}`, n: m.n }) },
      state: (state) => { if (!stopped && state === 'closed') timer = setTimeout(connect, AGAIN_MS) },
    })
    link.open()
  }
  connect()
  return {
    seen: (n) => link?.send({ t: 'ack', n }),
    stop: () => { stopped = true; clearTimeout(timer); link?.finish() },
  }
}

export interface FollowOptions {
  /** Where the chat stands, by the last scroll event. */
  from: () => number
  /** The offset that shows the end of the newest message. */
  end: () => number
  move: (y: number) => void
  /** False while a finger or something else holds the list. */
  free: () => boolean
  /** It reached the end and stands still, at this offset. */
  onRest: (y: number) => void
}
export interface Follow {
  go: () => void
  /** The end moved. */
  aim: () => void
  stop: () => void
  running: () => boolean
  /** The chat's scroll view, once it is there. */
  attach: (view: any) => void
}

/** One line of the message box: its text and the room above and under it. */
export const FIELD_LINE = 22
export const FIELD_PAD = 7
/** From here on the text scrolls inside the box. */
export const FIELD_MAX = 132

/** The height of the message box's field while nothing is typed: always one line. Left to iOS, it was at times measured a
 *  line taller after an answer, so "Ask Ghost" stood above the buttons until the chat was opened again (Owner's
 *  screenshot, 30 Dec 2026). With text in it the field grows by itself, so this gives undefined. */
export function emptyFieldHeight(text: string, fontScale: number): number | undefined {
  return text ? undefined : Math.ceil(FIELD_LINE * Math.max(1, fontScale)) + 2 * FIELD_PAD
}

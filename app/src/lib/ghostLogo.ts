/**
 * The Ghost Bot logo (Dec 2026): one ghost with two slanted eyes cut out of it, on a 512 x 512 grid.
 * Shared by the PC/web app (components/GhostLogo.tsx, the boot screen in index.html) and the iPhone app
 * (mobile/src/components/GhostLogo.tsx). The app icons in app/public and mobile/assets are drawn from it too.
 * Draw it with fill-rule "evenodd" so the eyes stay holes.
 */
export const GHOST_PATH =
  'M256 62C349 62 405 130 407 227C408 286 424 330 444 378C461 418 442 450 408 450' +
  'C381 450 362 411 333 411S286 450 256 450S208 411 179 411S131 450 104 450' +
  'C70 450 51 418 68 378C88 330 104 286 105 227C107 130 163 62 256 62Z' +
  'M197 151C179 154 167 170 170 188L184 274C187 292 203 304 221 301S251 282 248 264L234 178C231 160 215 148 197 151Z' +
  'M289 151C271 154 259 170 262 188L276 274C279 292 295 304 313 301S343 282 340 264L326 178C323 160 307 148 289 151Z'

/** The colour the logo was drawn in. In the apps it follows the text colour, so it shows in dark and light mode. */
export const GHOST_INK = '#121212'

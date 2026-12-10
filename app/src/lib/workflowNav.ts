/** Opening one workflow from elsewhere in the app (search): the Workflows page keeps the open workflow under this
 *  key and listens for the event while it is on screen. */
export const WORKFLOW_OPEN_KEY = 'ghost.workflows.open'
export const WORKFLOW_OPEN_EVENT = 'ghost:open-workflow'

export function openWorkflow(id: string) {
  try { localStorage.setItem(WORKFLOW_OPEN_KEY, id) } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(WORKFLOW_OPEN_EVENT, { detail: id }))
}

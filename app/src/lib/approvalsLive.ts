/** The PC and web app's waiting approvals (see approvalStore.ts), sent through this app's hub client. */
import { hub } from './hub'
import { createApprovalStore } from './approvalStore'
import { useGroove } from './store'

export const useApprovals = createApprovalStore(hub, (text) => useGroove.getState().say(text))

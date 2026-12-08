/** The iPhone app's waiting approvals (the shared rules are in app/src/lib/approvalStore.ts), through its hub client. */
import { Alert } from 'react-native'
import { createApprovalStore } from '@shared/lib/approvalStore'
import { hub } from './hub'

export const useApprovals = createApprovalStore(hub, (text) => Alert.alert('Ghost Bot', text))

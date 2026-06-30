export type CeremonyState = "SCHEDULED" | "OPENED" | "PAUSED" | "CLOSED" | "FINALIZED"
export type CeremonyType = "PHASE1" | "PHASE2"
export type CeremonyTimeoutType = "DYNAMIC" | "FIXED"

export interface CeremonyDocument {
  title: string
  description: string
  startDate: number
  endDate: number
  timeoutMechanismType: CeremonyTimeoutType
  penalty: number
  prefix: string
  state: CeremonyState
  type: CeremonyType
  coordinatorId: string
  lastUpdated: number
}

export interface CircuitMetadata {
  curve: string
  wires: number
  constraints: number
  privateInputs: number
  publicInputs: number
  labels: number
  outputs: number
  pot: number
}

export interface CircuitWaitingQueue {
  completedContributions: number
  contributors: string[]
  currentContributor: string
  failedContributions: number
}

export interface CircuitTimings {
  contributionComputation: number
  fullContribution: number
  verifyCloudFunction: number
}

export interface CircuitArtifacts {
  potFilename: string
  r1csFilename: string
  wasmFilename: string
  initialZkeyFilename: string
  potStoragePath: string
  r1csStoragePath: string
  wasmStoragePath: string
  initialZkeyStoragePath: string
  potBlake2bHash: string
  r1csBlake2bHash: string
  wasmBlake2bHash: string
  initialZkeyBlake2bHash: string
}

export interface CircuitDocument {
  name?: string
  description: string
  prefix?: string
  sequencePosition?: number
  zKeySizeInBytes?: number
  metadata?: CircuitMetadata
  files?: CircuitArtifacts
  avgTimings?: CircuitTimings
  waitingQueue?: CircuitWaitingQueue
  compiler?: {
    version: string
    commitHash: string
  }
  template?: {
    source: string
    commitHash: string
    paramsConfiguration: string[]
  }
  verification?: {
    cfOrVm: "CF" | "VM"
    vm?: {
      vmConfigurationType?: string
      vmDiskType?: string
      vmDiskSize?: number
      vmInstanceId?: string
    }
  }
  lastUpdated?: number
}

export interface ContributionFiles {
  transcriptFilename: string
  lastZkeyFilename: string
  transcriptStoragePath: string
  lastZkeyStoragePath: string
  transcriptBlake2bHash: string
  lastZkeyBlake2bHash: string
  verificationKeyBlake2bHash?: string
  verificationKeyFilename?: string
  verificationKeyStoragePath?: string
  verifierContractBlake2bHash?: string
  verifierContractFilename?: string
  verifierContractStoragePath?: string
}

export interface ContributionDocument {
  participantId: string
  contributionComputationTime: number
  verificationComputationTime: number
  zkeyIndex: string
  files: ContributionFiles
  verificationSoftware: {
    name: string
    version: string
    commitHash: string
  }
  valid: boolean
  lastUpdated: number
  beacon?: {
    value: string
    hash: string
  }
}

export interface ParticipantDocument {
  userId: string
  contributionProgress: number
  status: string
  contributions: {
    doc: string
    computationTime: number
    hash: string
  }[]
  lastUpdated: number
  contributionStartedAt: number
  contributionStep?: string
  verificationStartedAt?: number
}

export interface CeremonyWithId extends CeremonyDocument {
  id: string
}

export interface CircuitWithId extends CircuitDocument {
  id: string
}

export interface ContributionWithId extends ContributionDocument {
  id: string
}

export interface ParticipantWithId extends ParticipantDocument {
  id: string
}

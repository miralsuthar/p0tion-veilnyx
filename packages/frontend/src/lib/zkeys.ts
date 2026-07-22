import type { Functions } from "firebase/functions"
import { getAuth } from "firebase/auth"
import {
  generateGetObjectPreSignedUrl,
  getBucketName,
  getZkeyStorageFilePath,
} from "@p0tion/actions/browser"
import type { CircuitWithId, ContributionWithId } from "./types"
import { app, functions } from "./firebase"
import { signInWithGitHub } from "./auth"

const BUCKET_POSTFIX = process.env.NEXT_PUBLIC_CEREMONY_BUCKET_POSTFIX ?? ""
const GENESIS_ZKEY_INDEX = "00000"
const FINAL_ZKEY_INDEX = "final"

const cf = functions as unknown as Functions

export type ZkeyDownloadItem = {
  circuitId: string
  label: string
  filename: string
  storagePath: string
}

function formatZkeyIndex(progress: number): string {
  return progress.toString().padStart(GENESIS_ZKEY_INDEX.length, "0")
}

function circuitLabel(circuit: CircuitWithId): string {
  return (
    circuit.name ||
    circuit.prefix ||
    `Circuit #${circuit.sequencePosition ?? "?"}`
  )
}

function getFinalContribution(
  contributions: ContributionWithId[]
): ContributionWithId | null {
  return (
    contributions.find(
      (c) => c.valid && c.zkeyIndex === FINAL_ZKEY_INDEX
    ) ?? null
  )
}

function getLatestNumberedContribution(
  contributions: ContributionWithId[]
): ContributionWithId | null {
  const numbered = contributions.filter(
    (c) =>
      c.valid &&
      c.zkeyIndex !== FINAL_ZKEY_INDEX &&
      c.zkeyIndex !== GENESIS_ZKEY_INDEX
  )

  if (numbered.length === 0) return null

  return [...numbered].sort((a, b) =>
    b.zkeyIndex.localeCompare(a.zkeyIndex)
  )[0]
}

export function buildZkeyDownloadLists(
  circuits: CircuitWithId[],
  contributionsByCircuit: Record<string, ContributionWithId[]>,
  ceremonyFinalized: boolean
): { finalZkeys: ZkeyDownloadItem[]; lastZkeys: ZkeyDownloadItem[] } {
  const finalZkeys: ZkeyDownloadItem[] = []
  const lastZkeys: ZkeyDownloadItem[] = []

  for (const circuit of circuits) {
    const prefix = circuit.prefix
    if (!prefix) continue

    const contributions = contributionsByCircuit[circuit.id] ?? []
    const label = circuitLabel(circuit)

    const finalContribution = getFinalContribution(contributions)
    if (ceremonyFinalized || finalContribution) {
      const filename =
        finalContribution?.files?.lastZkeyFilename ??
        `${prefix}_${FINAL_ZKEY_INDEX}.zkey`
      const storagePath =
        finalContribution?.files?.lastZkeyStoragePath ??
        getZkeyStorageFilePath(prefix, filename)

      finalZkeys.push({
        circuitId: circuit.id,
        label,
        filename,
        storagePath,
      })
    }

    const latestContribution = getLatestNumberedContribution(contributions)
    const completed =
      circuit.waitingQueue?.completedContributions ??
      (latestContribution
        ? Number.parseInt(latestContribution.zkeyIndex, 10)
        : 0)

    if (latestContribution || completed > 0) {
      const filename =
        latestContribution?.files?.lastZkeyFilename ??
        `${prefix}_${formatZkeyIndex(
          latestContribution
            ? Number.parseInt(latestContribution.zkeyIndex, 10)
            : completed
        )}.zkey`
      const storagePath =
        latestContribution?.files?.lastZkeyStoragePath ??
        getZkeyStorageFilePath(prefix, filename)

      lastZkeys.push({
        circuitId: circuit.id,
        label,
        filename,
        storagePath,
      })
    }
  }

  return { finalZkeys, lastZkeys }
}

async function ensureAuthenticated(): Promise<void> {
  const auth = getAuth(app)
  if (!auth.currentUser) await signInWithGitHub()
}

export async function fetchZkeyDownloadUrl(
  ceremonyPrefix: string,
  storagePath: string
): Promise<string> {
  await ensureAuthenticated()

  const bucketName = getBucketName(ceremonyPrefix, BUCKET_POSTFIX)
  return generateGetObjectPreSignedUrl(cf, bucketName, storagePath)
}

export async function downloadZkeyFromS3(
  ceremonyPrefix: string,
  item: ZkeyDownloadItem
): Promise<void> {
  const url = await fetchZkeyDownloadUrl(ceremonyPrefix, item.storagePath)

  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = item.filename
  anchor.rel = "noopener noreferrer"
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
}

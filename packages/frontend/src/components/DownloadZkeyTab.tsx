"use client"

import { useMemo, useState } from "react"
import type { CeremonyWithId, CircuitWithId, ContributionWithId } from "@/lib/types"
import {
  buildZkeyDownloadLists,
  downloadZkeyFromS3,
  type ZkeyDownloadItem,
} from "@/lib/zkeys"

interface DownloadZkeyTabProps {
  ceremony: CeremonyWithId
  circuits: CircuitWithId[]
  contributionsByCircuit: Record<string, ContributionWithId[]>
}

function CloudDownloadIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      className="shrink-0 text-white/80"
    >
      <path d="M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.9-1A4 4 0 0 1 19 14a3 3 0 0 1 0 6H7z" />
      <path d="M12 11v6" />
      <path d="M9.5 14 12 16.5 14.5 14" />
    </svg>
  )
}

function DownloadSection({
  title,
  description,
  items,
  ceremonyPrefix,
}: {
  title: string
  description: string
  items: ZkeyDownloadItem[]
  ceremonyPrefix: string
}) {
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleDownload = async (item: ZkeyDownloadItem) => {
    const key = `${item.circuitId}-${item.filename}`
    setDownloadingKey(key)
    setError(null)

    try {
      await downloadZkeyFromS3(ceremonyPrefix, item)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to download this zKey."
      setError(message)
    } finally {
      setDownloadingKey(null)
    }
  }

  if (items.length === 0) return null

  return (
    <section className="text-center">
      <h3 className="text-lg font-bold text-white">{title}</h3>
      <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-white/70">
        {description}
      </p>

      {error && (
        <p className="mx-auto mt-4 max-w-2xl rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-300">
          {error}
        </p>
      )}

      <div className="mx-auto mt-6 grid max-w-5xl grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => {
          const key = `${item.circuitId}-${item.filename}`
          const isDownloading = downloadingKey === key

          return (
            <button
              key={key}
              type="button"
              disabled={isDownloading}
              onClick={() => handleDownload(item)}
              className="flex items-center gap-3 rounded-xl border border-white/[0.1] bg-[#111111] px-4 py-3 text-left transition-colors hover:border-white/[0.18] hover:bg-[#161616] disabled:cursor-wait disabled:opacity-60"
            >
              <CloudDownloadIcon />
              <span className="min-w-0 text-sm font-medium leading-snug text-white">
                {isDownloading ? "Preparing download…" : `Download ${item.filename}`}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export default function DownloadZkeyTab({
  ceremony,
  circuits,
  contributionsByCircuit,
}: DownloadZkeyTabProps) {
  const { finalZkeys, lastZkeys } = useMemo(
    () =>
      buildZkeyDownloadLists(
        circuits,
        contributionsByCircuit,
        ceremony.state === "FINALIZED"
      ),
    [circuits, contributionsByCircuit, ceremony.state]
  )

  if (circuits.length === 0) {
    return (
      <p className="py-12 text-center text-sm text-white/70">
        No circuits available.
      </p>
    )
  }

  if (finalZkeys.length === 0 && lastZkeys.length === 0) {
    return (
      <p className="py-12 text-center text-sm text-white/70">
        No zKey files are available to download yet.
      </p>
    )
  }

  return (
    <div className="space-y-14 py-4">
      <DownloadSection
        title="Download Final ZKey(s)"
        description="Press the button below to download the final ZKey files from the S3 bucket."
        items={finalZkeys}
        ceremonyPrefix={ceremony.prefix}
      />

      <DownloadSection
        title="Download Last ZKey(s)"
        description="You can use this zkey(s) with the beacon value to verify that the final zKey(s) was computed correctly."
        items={lastZkeys}
        ceremonyPrefix={ceremony.prefix}
      />
    </div>
  )
}

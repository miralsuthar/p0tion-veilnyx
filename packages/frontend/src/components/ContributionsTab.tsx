"use client"

import type { CircuitWithId, ContributionWithId } from "@/lib/types"
import { formatDuration, shortenHash } from "@/lib/utils"

interface ContributionsTabProps {
  circuits: CircuitWithId[]
  contributionsByCircuit: Record<string, ContributionWithId[]>
}

export default function ContributionsTab({
  circuits,
  contributionsByCircuit,
}: ContributionsTabProps) {
  const allContributions = circuits.flatMap((circuit) =>
    (contributionsByCircuit[circuit.id] || []).map((c) => ({
      ...c,
      circuitName:
        circuit.name || circuit.prefix || `Circuit #${circuit.sequencePosition}`,
    }))
  )

  if (allContributions.length === 0) {
    return (
      <div className="rounded-lg border border-dark-border bg-dark-surface py-12 text-center">
        <p className="text-dark-text-secondary">No contributions yet.</p>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-dark-border bg-dark-surface">
      {/* Table header */}
      <div className="grid grid-cols-12 gap-2 border-b border-dark-border px-5 py-3 text-xs font-semibold uppercase tracking-wide text-dark-text-secondary">
        <div className="col-span-1">#</div>
        <div className="col-span-3">Contributor</div>
        <div className="col-span-3">Circuit</div>
        <div className="col-span-2 text-right">Computation</div>
        <div className="col-span-2 text-right">Verification</div>
        <div className="col-span-1 text-center">Valid</div>
      </div>

      {/* Rows */}
      <div className="divide-y divide-dark-border">
        {allContributions.map((contribution) => (
          <div
            key={contribution.id}
            className="grid grid-cols-12 items-center gap-2 px-5 py-3 text-sm transition-colors hover:bg-dark-hover"
          >
            <div className="col-span-1 font-mono text-xs text-dark-text-secondary">
              {contribution.zkeyIndex}
            </div>
            <div className="col-span-3 truncate text-dark-text">
              {shortenHash(contribution.participantId, 8)}
            </div>
            <div className="col-span-3 truncate text-dark-text-secondary">
              {contribution.circuitName}
            </div>
            <div className="col-span-2 text-right font-mono text-xs text-dark-text-secondary">
              {formatDuration(contribution.contributionComputationTime)}
            </div>
            <div className="col-span-2 text-right font-mono text-xs text-dark-text-secondary">
              {formatDuration(contribution.verificationComputationTime)}
            </div>
            <div className="col-span-1 text-center">
              {contribution.valid ? (
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-green-900/40 text-green-400">
                  <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </span>
              ) : (
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-red-900/40 text-red-400">
                  <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

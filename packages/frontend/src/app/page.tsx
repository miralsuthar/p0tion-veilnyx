"use client"

import { useCeremonies, useCeremonyDetail } from "@/lib/hooks"
import CeremonyDetail from "@/components/CeremonyDetail"
import HeroBanner from "@/components/HeroBanner"

export default function Home() {
  const { ceremonies, loading: listLoading, error: listError } = useCeremonies()
  const ceremonyId = ceremonies[0]?.id ?? ""

  const {
    ceremony,
    circuits,
    contributionsByCircuit,
    participants,
    avatars,
    loading: detailLoading,
    error: detailError,
  } = useCeremonyDetail(ceremonyId)

  const loading =
    listLoading || (!!ceremonyId && (detailLoading || (!ceremony && !detailError)))
  const error = listError || detailError

  return (
    <>
      <HeroBanner />
      <div className="mx-auto max-w-4xl px-4 py-8">
        {loading ? (
          <DetailLoading />
        ) : error || !ceremony ? (
          <p className="py-12 text-center text-sm text-white/75">
            Unable to load ceremony data.
          </p>
        ) : (
          <CeremonyDetail
            ceremony={ceremony}
            circuits={circuits}
            contributionsByCircuit={contributionsByCircuit}
            participants={participants}
            avatars={avatars}
          />
        )}
      </div>
    </>
  )
}

function DetailLoading() {
  return (
    <div className="space-y-4">
      <div className="mx-auto h-8 w-64 animate-pulse rounded-xl bg-dark-surface" />
      <div className="mx-auto h-4 w-48 animate-pulse rounded bg-dark-surface" />
      <div className="mx-auto flex justify-center gap-1.5 py-2">
        {[...Array(5)].map((_, i) => (
          <div
            key={i}
            className="h-6 w-20 animate-pulse rounded-lg bg-dark-surface"
          />
        ))}
      </div>
      <div className="mx-auto flex justify-center py-2">
        {[...Array(6)].map((_, i) => (
          <div
            key={i}
            className="-ml-2 h-9 w-9 animate-pulse rounded-full bg-dark-surface first:ml-0"
          />
        ))}
      </div>
      <div className="h-px w-full bg-white/[0.08]" />
      {[...Array(3)].map((_, i) => (
        <div
          key={i}
          className="h-48 w-full animate-pulse rounded-2xl bg-dark-surface"
        />
      ))}
    </div>
  )
}

"use client"

import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { useCeremonyDetail } from "@/lib/hooks"
import CeremonyDetail from "@/components/CeremonyDetail"

function CeremonyContent() {
  const searchParams = useSearchParams()
  const id = searchParams.get("id")

  if (!id) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <h2 className="mb-2 text-2xl font-black text-white">
          No Ceremony Selected
        </h2>
        <p className="mb-6 text-sm text-white/45">
          Please select a ceremony from the list.
        </p>
        <Link
          href="/"
          className="rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90"
        >
          Back to Ceremonies
        </Link>
      </div>
    )
  }

  return <CeremonyLoader id={id} />
}

function CeremonyLoader({ id }: { id: string }) {
  const {
    ceremony,
    circuits,
    contributionsByCircuit,
    participants,
    avatars,
    loading,
    error,
  } = useCeremonyDetail(id)

  if (loading) return <DetailLoading />

  if (error || !ceremony) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <h2 className="mb-2 text-2xl font-black text-white">Not Found</h2>
        <p className="mb-6 text-sm text-white/45">
          The ceremony you&apos;re looking for doesn&apos;t exist.
        </p>
        <Link
          href="/"
          className="rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90"
        >
          Back to Ceremonies
        </Link>
      </div>
    )
  }

  return (
    <CeremonyDetail
      ceremony={ceremony}
      circuits={circuits}
      contributionsByCircuit={contributionsByCircuit}
      participants={participants}
      avatars={avatars}
    />
  )
}

export default function CeremonyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <Suspense fallback={<DetailLoading />}>
        <CeremonyContent />
      </Suspense>
    </div>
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

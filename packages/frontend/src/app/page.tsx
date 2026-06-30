"use client"

import { useCeremonies } from "@/lib/hooks"
import CeremonyList from "@/components/CeremonyList"
import HeroBanner from "@/components/HeroBanner"

export default function Home() {
  const { ceremonies, loading, error } = useCeremonies()

  return (
    <>
      <HeroBanner />
      <div className="mx-auto max-w-4xl px-4 py-8">
        {loading ? (
          <CeremoniesLoading />
        ) : error ? (
          <CeremonyList ceremonies={[]} />
        ) : (
          <CeremonyList ceremonies={ceremonies} />
        )}
      </div>
    </>
  )
}

function CeremoniesLoading() {
  return (
    <div className="space-y-3">
      <div className="h-10 w-full animate-pulse rounded-xl bg-dark-surface" />
      <div className="h-5 w-36 animate-pulse rounded bg-dark-surface" />
      {[...Array(5)].map((_, i) => (
        <div
          key={i}
          className="h-28 w-full animate-pulse rounded-2xl bg-dark-surface"
        />
      ))}
    </div>
  )
}

"use client"

import { useState, useMemo } from "react"
import type { CeremonyWithId } from "@/lib/types"
import CeremonyCard from "./CeremonyCard"
import SearchBar from "./SearchBar"

interface CeremonyListProps {
  ceremonies: CeremonyWithId[]
}

export default function CeremonyList({ ceremonies }: CeremonyListProps) {
  const [search, setSearch] = useState("")

  const filtered = useMemo(() => {
    if (!search.trim()) return ceremonies
    const q = search.toLowerCase()
    return ceremonies.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.prefix.toLowerCase().includes(q)
    )
  }, [ceremonies, search])

  return (
    <div className="space-y-4">
      <SearchBar value={search} onChange={setSearch} />

      <div className="flex items-center justify-between pt-1">
        <h2 className="text-xs font-bold uppercase tracking-[1.5px] text-white/40">
          Active Ceremonies
        </h2>
        <span className="font-mono text-[11px] text-white/25">
          {filtered.length} {filtered.length === 1 ? "result" : "results"}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="py-12 text-center text-sm text-white/45">
          {search
            ? "No ceremonies match your search."
            : "No ceremonies found."}
        </p>
      ) : (
        <div className="space-y-3">
          {filtered.map((ceremony) => (
            <CeremonyCard key={ceremony.id} ceremony={ceremony} />
          ))}
        </div>
      )}
    </div>
  )
}

"use client"

import { useEffect, useState, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import ContributeFlow from "../../components/ContributeFlow"
import { getCeremonyById } from "../../lib/ceremonies"

function ContributePageInner() {
    const params = useSearchParams()
    const ceremonyId = params.get("id")
    const [prefix, setPrefix] = useState<string | null>(null)
    const [notFound, setNotFound] = useState(false)

    useEffect(() => {
        if (!ceremonyId) return
        getCeremonyById(ceremonyId).then((c) => {
            if (!c) setNotFound(true)
            else setPrefix((c as { prefix?: string }).prefix ?? "")
        })
    }, [ceremonyId])

    if (!ceremonyId) return <p className="text-dark-text-secondary">No ceremony specified.</p>
    if (notFound) return <p className="text-dark-text-secondary">Ceremony not found.</p>
    if (prefix === null) return <p className="text-dark-text-secondary">Loading…</p>

    return (
        <div className="mx-auto max-w-2xl py-8">
            <ContributeFlow ceremonyId={ceremonyId} ceremonyPrefix={prefix} />
        </div>
    )
}

export default function ContributePage() {
    return (
        <Suspense fallback={<p className="text-dark-text-secondary">Loading…</p>}>
            <ContributePageInner />
        </Suspense>
    )
}

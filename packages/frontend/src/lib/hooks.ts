"use client"

import { useState, useEffect } from "react"
import {
  getAllCeremonies,
  getCeremonyById,
  getCeremonyCircuits,
  getCircuitContributions,
  getCeremonyParticipants,
  getParticipantAvatars,
} from "./ceremonies"
import type {
  CeremonyWithId,
  CircuitWithId,
  ContributionWithId,
  ParticipantWithId,
} from "./types"

export function useCeremonies() {
  const [ceremonies, setCeremonies] = useState<CeremonyWithId[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getAllCeremonies()
      .then(setCeremonies)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  return { ceremonies, loading, error }
}

export function useCeremonyDetail(ceremonyId: string) {
  const [ceremony, setCeremony] = useState<CeremonyWithId | null>(null)
  const [circuits, setCircuits] = useState<CircuitWithId[]>([])
  const [contributionsByCircuit, setContributionsByCircuit] = useState<
    Record<string, ContributionWithId[]>
  >({})
  const [participants, setParticipants] = useState<ParticipantWithId[]>([])
  const [avatars, setAvatars] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const cer = await getCeremonyById(ceremonyId)
        if (cancelled) return
        if (!cer) {
          setError("Ceremony not found")
          setLoading(false)
          return
        }
        setCeremony(cer)

        const [circs, parts] = await Promise.all([
          getCeremonyCircuits(ceremonyId),
          getCeremonyParticipants(ceremonyId),
        ])
        if (cancelled) return
        setCircuits(circs)
        setParticipants(parts)

        const [contribs, avs] = await Promise.all([
          loadContributions(ceremonyId, circs),
          getParticipantAvatars(parts.map((p) => p.id)),
        ])
        if (cancelled) return
        setContributionsByCircuit(contribs)
        setAvatars(avs)
      } catch (e: any) {
        if (!cancelled) setError(e.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [ceremonyId])

  return { ceremony, circuits, contributionsByCircuit, participants, avatars, loading, error }
}

async function loadContributions(
  ceremonyId: string,
  circuits: CircuitWithId[]
): Promise<Record<string, ContributionWithId[]>> {
  const result: Record<string, ContributionWithId[]> = {}
  await Promise.all(
    circuits.map(async (circuit) => {
      try {
        result[circuit.id] = await getCircuitContributions(
          ceremonyId,
          circuit.id
        )
      } catch {
        result[circuit.id] = []
      }
    })
  )
  return result
}

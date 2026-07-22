"use client"

import { useState, useEffect, useRef, useCallback } from "react"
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

const POLL_INTERVAL_MS = 2 * 60 * 1000 // 2 minutes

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
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async (isInitial: boolean) => {
    try {
      const cer = await getCeremonyById(ceremonyId)
      if (!cer) {
        if (isInitial) setError("Ceremony not found")
        return
      }
      setCeremony(cer)

      const [circs, parts] = await Promise.all([
        getCeremonyCircuits(ceremonyId),
        getCeremonyParticipants(ceremonyId),
      ])
      setCircuits(circs)
      setParticipants(parts)

      const [contribs, avs] = await Promise.all([
        loadContributions(ceremonyId, circs),
        getParticipantAvatars(parts.map((p) => p.id)),
      ])
      setContributionsByCircuit(contribs)
      setAvatars(avs)
    } catch (e: any) {
      if (isInitial) setError(e.message)
    } finally {
      if (isInitial) setLoading(false)
    }
  }, [ceremonyId])

  useEffect(() => {
    if (!ceremonyId) {
      setLoading(false)
      return
    }

    load(true)

    intervalRef.current = setInterval(() => load(false), POLL_INTERVAL_MS)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [ceremonyId, load])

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

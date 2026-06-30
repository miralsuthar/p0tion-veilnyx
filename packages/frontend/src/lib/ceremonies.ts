import {
  collection,
  getDocs,
  doc,
  getDoc,
  query,
  orderBy,
  DocumentData,
} from "firebase/firestore"
import { db } from "./firebase"
import type {
  CeremonyWithId,
  CircuitWithId,
  ContributionWithId,
  ParticipantWithId,
} from "./types"

export async function getAllCeremonies(): Promise<CeremonyWithId[]> {
  const ceremoniesRef = collection(db, "ceremonies")
  const q = query(ceremoniesRef, orderBy("startDate", "desc"))
  const snapshot = await getDocs(q)

  return snapshot.docs.map((d) => ({
    id: d.id,
    ...(d.data() as DocumentData),
  })) as CeremonyWithId[]
}

export async function getCeremonyById(
  ceremonyId: string
): Promise<CeremonyWithId | null> {
  const docRef = doc(db, "ceremonies", ceremonyId)
  const snapshot = await getDoc(docRef)

  if (!snapshot.exists()) return null

  return {
    id: snapshot.id,
    ...(snapshot.data() as DocumentData),
  } as CeremonyWithId
}

export async function getCeremonyCircuits(
  ceremonyId: string
): Promise<CircuitWithId[]> {
  const circuitsRef = collection(db, `ceremonies/${ceremonyId}/circuits`)
  const snapshot = await getDocs(circuitsRef)

  return snapshot.docs
    .map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as DocumentData),
        }) as CircuitWithId
    )
    .sort((a, b) => (a.sequencePosition ?? 0) - (b.sequencePosition ?? 0))
}

export async function getCircuitContributions(
  ceremonyId: string,
  circuitId: string
): Promise<ContributionWithId[]> {
  const contribsRef = collection(
    db,
    `ceremonies/${ceremonyId}/circuits/${circuitId}/contributions`
  )
  const snapshot = await getDocs(contribsRef)

  return snapshot.docs
    .map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as DocumentData),
        }) as ContributionWithId
    )
    .sort((a, b) => a.zkeyIndex.localeCompare(b.zkeyIndex))
}

export async function getCeremonyParticipants(
  ceremonyId: string
): Promise<ParticipantWithId[]> {
  const participantsRef = collection(
    db,
    `ceremonies/${ceremonyId}/participants`
  )
  const snapshot = await getDocs(participantsRef)

  return snapshot.docs.map(
    (d) =>
      ({
        id: d.id,
        ...(d.data() as DocumentData),
      }) as ParticipantWithId
  )
}

export async function getParticipantAvatars(
  participantIds: string[]
): Promise<Record<string, string>> {
  if (participantIds.length === 0) return {}

  const avatars: Record<string, string> = {}
  await Promise.all(
    participantIds.map(async (id) => {
      try {
        const docRef = doc(db, "avatars", id)
        const snapshot = await getDoc(docRef)
        if (snapshot.exists()) {
          const data = snapshot.data()
          if (data?.avatarUrl) {
            avatars[id] = data.avatarUrl
          }
        }
      } catch {
        // skip if avatar not found
      }
    })
  )
  return avatars
}

import { httpsCallable } from "firebase/functions"
import { functions } from "./firebase"

// Wiring for server-side attestation publishing (Option A).
// Phase 4 calls this after the contribution is uploaded and server-verified. The browser sends ONLY
// the ceremonyId; the publishAttestation Cloud Function derives everything authoritative server-side
// (the verified files.lastZkeyBlake2bHash, the contributor identity) and returns ONLY the gist URL.
// No token is ever sent or received here.

/**
 * Ask the backend to publish the contributor's public attestation as a gist.
 * @param ceremonyId <string> - the ceremony identifier.
 * @returns <Promise<string>> - the URL of the published gist.
 */
export const publishAttestation = async (ceremonyId: string): Promise<string> => {
    const call = httpsCallable<{ ceremonyId: string }, { gistUrl: string }>(functions, "publishAttestation")
    const { data } = await call({ ceremonyId })
    return data.gistUrl
}

import {
    getAuth,
    GithubAuthProvider,
    signInWithPopup,
    signOut,
    setPersistence,
    inMemoryPersistence,
    type User
} from "firebase/auth"
import { app } from "./firebase"

// Browser GitHub auth for the contributor flow.
//
// SECURITY (Option A — server-side attestation publishing):
//  - The browser requests IDENTITY ONLY. There is deliberately NO provider.addScope("gist") and NO
//    GithubAuthProvider.credentialFromResult token capture here. The browser never holds a gist-scoped
//    (or any) GitHub OAuth access token — by construction there is no variable that could.
//  - Attestation publishing happens entirely in the publishAttestation Cloud Function using a
//    server-side bot token (Secret Manager). Do NOT reintroduce a gist scope or send any token to the
//    CF; that would put a write-scoped token in the browser / on the wire and is strictly worse.
//  - Firebase session uses inMemoryPersistence: nothing is written to IndexedDB; a reload logs out
//    (cheap re-login is the accepted trade for a one-shot contributor flow).
//
// The backend anti-sybil/reputation check (registerAuthUser) is provider-based (providerData[0]
// github.com + uid) and is unaffected by popup-vs-device-flow — it is unchanged.

/**
 * Sign in with GitHub via a Firebase popup, requesting identity only (no gist scope).
 * @returns <Promise<User>> - the authenticated Firebase user.
 */
export const signInWithGitHub = async (): Promise<User> => {
    const auth = getAuth(app)
    // Do not persist the Firebase session to IndexedDB; strict posture for a one-shot contributor.
    await setPersistence(auth, inMemoryPersistence)
    const provider = new GithubAuthProvider() // identity only — no scopes added
    const result = await signInWithPopup(auth, provider)
    return result.user
}

/**
 * Sign the current user out.
 */
export const logout = async (): Promise<void> => {
    await signOut(getAuth(app))
}

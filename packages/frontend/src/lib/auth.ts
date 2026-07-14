import {
    getAuth,
    GithubAuthProvider,
    signInWithPopup,
    signOut,
    setPersistence,
    inMemoryPersistence,
    onAuthStateChanged,
    type User
} from "firebase/auth"
import { doc, getDocFromServer } from "firebase/firestore"
import { app, db } from "./firebase"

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
 * Clears any stale/partial session first so a previous sign-in can't break this one.
 * @returns <Promise<User>> - the authenticated Firebase user.
 */
export const signInWithGitHub = async (): Promise<User> => {
    const auth = getAuth(app)
    // Do not persist the Firebase session to IndexedDB; strict posture for a one-shot contributor.
    await setPersistence(auth, inMemoryPersistence)
    // Clean slate: a leftover session from a previous attempt causes the next sign-in to error.
    if (auth.currentUser) {
        try {
            await signOut(auth)
        } catch {
            /* best effort */
        }
    }
    const provider = new GithubAuthProvider() // identity only — no scopes added
    const result = await signInWithPopup(auth, provider)
    return result.user
}

/**
 * Sign the current user out (best effort — never throws).
 */
export const logout = async (): Promise<void> => {
    try {
        await signOut(getAuth(app))
    } catch {
        /* best effort */
    }
}

/**
 * Subscribe to Firebase auth state. Use this to drive the UI so it always reflects the real session.
 * @returns the unsubscribe function.
 */
export const onAuthChange = (cb: (user: User | null) => void): (() => void) =>
    onAuthStateChanged(getAuth(app), cb)

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Wait until backend onboarding finishes for a first-time user: the Firestore `users` document
 * exists and the ID token carries the `participant` (or `coordinator`) custom claim set by
 * `processSignUpWithCustomClaims`. Without this, `checkParticipantForCeremony` rejects with
 * FAILED_PRECONDITION because the token has no role claim yet.
 */
export const prepareUserForContribution = async (user: User, maxWaitMs = 60_000): Promise<void> => {
    const userRef = doc(db, "users", user.uid)
    const deadline = Date.now() + maxWaitMs
    let attempt = 0

    while (Date.now() < deadline) {
        attempt++
        const userSnap = await getDocFromServer(userRef)
        if (userSnap.exists()) {
            const tokenResult = await user.getIdTokenResult(true)
            if (tokenResult.claims.participant || tokenResult.claims.coordinator) {
                return
            }
        }
        const delay = Math.min(500 * 2 ** (attempt - 1), 4000)
        await sleep(delay)
    }

    throw new Error("Your account is still being set up. Please wait a moment and try again.")
}

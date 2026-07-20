import * as functions from "firebase-functions"
import { UserRecord } from "firebase-functions/v1/auth"
import admin from "firebase-admin"
import dotenv from "dotenv"
import { commonTerms } from "@p0tion/actions"
import { encode } from "html-entities"
import { getCurrentServerTimestampInMillis } from "../lib/utils"
import { logAndThrowError, makeError, printLog, SPECIFIC_ERRORS } from "../lib/errors"
import { LogLevel } from "../types/enums"

dotenv.config()

/** Fallback minimum GitHub account age (30 days) used when GITHUB_MINIMUM_AGE is not configured. */
const DEFAULT_GITHUB_MINIMUM_AGE_MS = 2592000000

/**
 * Fetch the creation date of a GitHub account.
 * @param githubUserId <string> the numeric GitHub user id (providerData[0].uid).
 * @returns <Promise<Date>> when the account was created.
 * @dev throws on any transport/API failure so the caller can decide how to treat an inconclusive
 * result — a GitHub outage or rate limit must never be mistaken for a too-young account.
 */
const getGitHubAccountCreationDate = async (githubUserId: string): Promise<Date> => {
    const token = process.env.GITHUB_ACCESS_TOKEN
    const response = await fetch(`https://api.github.com/user/${githubUserId}`, {
        method: "GET",
        headers: token ? { Authorization: `token ${token}` } : {}
    })

    if (response.status !== 200)
        throw new Error(`GitHub API returned status ${response.status} for user ${githubUserId}`)

    const { created_at: createdAt } = (await response.json()) as any
    const creationDate = new Date(createdAt)

    if (!createdAt || Number.isNaN(creationDate.getTime()))
        throw new Error(`GitHub API returned an unparseable created_at for user ${githubUserId}`)

    return creationDate
}

/**
 * Record the authenticated user information inside the Firestore DB upon authentication.
 * @dev the data is recorded in a new document in the `users` collection.
 * @notice this method is automatically triggered upon user authentication in the Firebase app
 * which uses the Firebase Authentication service.
 */
export const registerAuthUser = functions
    .region("europe-west1")
    .runWith({
        memory: "1GB"
    })
    .auth.user()
    .onCreate(async (user: UserRecord) => {
        // Get DB.
        const firestore = admin.firestore()
        // Get user information.
        if (!user.uid) logAndThrowError(SPECIFIC_ERRORS.SE_AUTH_NO_CURRENT_AUTH_USER)
        // The user object has basic properties such as display name, email, etc.
        const { displayName } = user
        const { email } = user
        const { photoURL } = user
        const { emailVerified } = user
        // Metadata.
        const { creationTime } = user.metadata
        const { lastSignInTime } = user.metadata
        // The user's ID, unique to the Firebase project. Do NOT use
        // this value to authenticate with your backend server, if
        // you have one. Use User.getToken() instead.
        const { uid } = user
        // Reference to a document using uid.
        const userRef = firestore.collection(commonTerms.collections.users.name).doc(uid)
        // html encode the display name (or put the ID if the name is not displayed)
        const encodedDisplayName =
            user.displayName === "Null" || user.displayName === null ? user.uid : encode(displayName)

        // Store the avatar URL of a contributor. It comes from the provider profile rather than a
        // GitHub API lookup, so it stays correct even when the age check below is inconclusive.
        const avatarUrl: string = photoURL || user.providerData[0]?.photoURL || ""

        // Anti-sybil: the GitHub account must be at least GITHUB_MINIMUM_AGE old.
        //
        // This is the ONLY remaining reputation requirement — the minimum followers / following /
        // public repos thresholds were removed deliberately, as they rejected plenty of legitimate
        // contributors. Account age is kept because it is the one signal a freshly-minted sybil
        // account cannot manufacture on demand.
        //
        // Coordinators are exempt, and a definitive "too young" verdict is the ONLY condition that
        // rejects a sign-up. An inconclusive check (GitHub down, rate limited, missing token) logs a
        // warning and lets the user through: previously any such error deleted the Firebase user,
        // which silently destroyed legitimate accounts whenever GitHub hiccuped.
        const isCoordinator =
            !!email &&
            (email.endsWith(`@${process.env.CUSTOM_CLAIMS_COORDINATOR_EMAIL_ADDRESS_OR_DOMAIN}`) ||
                email === process.env.CUSTOM_CLAIMS_COORDINATOR_EMAIL_ADDRESS_OR_DOMAIN)

        if (!isCoordinator && user.providerData.length > 0 && user.providerData[0].providerId === "github.com") {
            const minimumAge = Number(process.env.GITHUB_MINIMUM_AGE) || DEFAULT_GITHUB_MINIMUM_AGE_MS
            if (!process.env.GITHUB_MINIMUM_AGE)
                printLog(
                    `GITHUB_MINIMUM_AGE is not configured; falling back to ${DEFAULT_GITHUB_MINIMUM_AGE_MS}ms`,
                    LogLevel.WARN
                )

            let creationDate: Date | undefined
            try {
                creationDate = await getGitHubAccountCreationDate(user.providerData[0].uid)
            } catch (error: any) {
                // Inconclusive — allow the sign-up rather than delete a possibly-legitimate user.
                printLog(
                    `Could not verify the GitHub account age for user ${uid}; allowing sign-up. ${error}`,
                    LogLevel.WARN
                )
            }

            if (creationDate && creationDate.getTime() > Date.now() - minimumAge) {
                const minimumAgeInDays = Math.round(minimumAge / 86400000)
                // Definitively too young: remove the account so it cannot hold a ceremony slot.
                await admin.auth().deleteUser(user.uid)
                logAndThrowError(
                    makeError(
                        "permission-denied",
                        `The GitHub account is too new to sign up. It must be at least ${minimumAgeInDays} days old.`,
                        `The GitHub account for user ${uid} was created on ${creationDate.toISOString()}, which is less than the required ${minimumAgeInDays} days. Please contact the administrator if you think this is a mistake.`
                    )
                )
            }

            printLog(`GitHub account age check passed for user ${uid}`, LogLevel.DEBUG)
        }
        // Set document (nb. we refer to providerData[0] because we use Github OAuth provider only).
        // In future releases we might want to loop through the providerData array as we support
        // more providers.
        await userRef.set({
            name: encodedDisplayName,
            encodedDisplayName,
            // Metadata.
            creationTime,
            lastSignInTime: lastSignInTime || creationTime,
            // Optional.
            email: email || "",
            emailVerified: emailVerified || false,
            photoURL: photoURL || "",
            lastUpdated: getCurrentServerTimestampInMillis()
        })

        // we want to create a new collection for the users to store the avatars
        const avatarRef = firestore.collection(commonTerms.collections.avatars.name).doc(uid)
        await avatarRef.set({
            avatarUrl: avatarUrl || ""
        })
        printLog(`Authenticated user document with identifier ${uid} has been correctly stored`, LogLevel.DEBUG)
        printLog(`Authenticated user avatar with identifier ${uid} has been correctly stored`, LogLevel.DEBUG)
    })
/**
 * Set custom claims for role-based access control on the newly created user.
 * @notice this method is automatically triggered upon user authentication in the Firebase app
 * which uses the Firebase Authentication service.
 */
export const processSignUpWithCustomClaims = functions
    .region("europe-west1")
    .runWith({
        memory: "1GB"
    })
    .auth.user()
    .onCreate(async (user: UserRecord) => {
        // Get user information.
        if (!user.uid) logAndThrowError(SPECIFIC_ERRORS.SE_AUTH_NO_CURRENT_AUTH_USER)
        // Prepare state.
        let customClaims: any
        // Check if user meets role criteria to be a coordinator.
        if (
            user.email &&
            (user.email.endsWith(`@${process.env.CUSTOM_CLAIMS_COORDINATOR_EMAIL_ADDRESS_OR_DOMAIN}`) ||
                user.email === process.env.CUSTOM_CLAIMS_COORDINATOR_EMAIL_ADDRESS_OR_DOMAIN)
        ) {
            customClaims = { coordinator: true }
            printLog(`Authenticated user ${user.uid} has been identified as coordinator`, LogLevel.DEBUG)
        } else {
            customClaims = { participant: true }
            printLog(`Authenticated user ${user.uid} has been identified as participant`, LogLevel.DEBUG)
        }
        try {
            // Set custom user claims on this newly created user.
            await admin.auth().setCustomUserClaims(user.uid, customClaims)
        } catch (error: any) {
            const specificError = SPECIFIC_ERRORS.SE_AUTH_SET_CUSTOM_USER_CLAIMS_FAIL
            const additionalDetails = error.toString()
            logAndThrowError(makeError(specificError.code, specificError.message, additionalDetails))
        }
    })

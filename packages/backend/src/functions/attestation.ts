import * as functions from "firebase-functions"
import admin from "firebase-admin"
import dotenv from "dotenv"
import {
    commonTerms,
    getContributionsCollectionPath,
    getPublicAttestationPreambleForContributor
} from "@p0tion/actions"
import { getCeremonyCircuits, getDocumentById } from "../lib/utils"
import { COMMON_ERRORS, SPECIFIC_ERRORS, logAndThrowError, printLog } from "../lib/errors"
import { LogLevel } from "../types/enums"

dotenv.config()

/**
 * Publish the contributor's public attestation as a GitHub gist, SERVER-SIDE (Option A).
 *
 * SECURITY
 *  - The browser holds NO gist token. This function uses a ceremony BOT token bound from Secret Manager
 *    via runWith({ secrets: ["GIST_BOT_TOKEN"] }) -> process.env.GIST_BOT_TOKEN.
 *  - The bot token is NEVER logged, NEVER returned to the client, NEVER placed in a surfaced error.
 *    The function returns ONLY { gistUrl }.
 *  - Do NOT change this function to accept a client-supplied token. That would put a write-scoped token
 *    on the wire and in the server's request path — strictly worse than the current design, and it
 *    defeats the entire reason Option A exists. The browser is never in the gist business.
 *  - The attestation attests to the SERVER-AUTHORITATIVE files.lastZkeyBlake2bHash (the value the
 *    verification function computed and trusts), filtered to valid === true contributions — NOT the
 *    client-reported participant contribution hash.
 *  - The contributor identifier (@handle/display name) is derived from the Firebase Auth record
 *    server-side; it is cosmetic (a human-readable record), not the security-bearing value.
 */
export const publishAttestation = functions
    .region("europe-west1")
    .runWith({ memory: "256MB", secrets: ["GIST_BOT_TOKEN"] })
    .https.onCall(async (data: { ceremonyId: string }, context: functions.https.CallableContext) => {
        // AuthN/Z: must be an authenticated participant or coordinator.
        if (!context.auth || (!context.auth.token.participant && !context.auth.token.coordinator))
            logAndThrowError(SPECIFIC_ERRORS.SE_AUTH_NO_CURRENT_AUTH_USER)
        if (!data.ceremonyId) logAndThrowError(COMMON_ERRORS.CM_MISSING_OR_WRONG_INPUT_DATA)

        // Server configuration: bot token must be present. Surface a generic config error; never echo it.
        const botToken = process.env.GIST_BOT_TOKEN
        if (!botToken) {
            printLog("publishAttestation: GIST_BOT_TOKEN secret is not set (server misconfiguration).", LogLevel.ERROR)
            logAndThrowError(SPECIFIC_ERRORS.SE_ATTESTATION_BOT_TOKEN_MISSING)
        }

        const { ceremonyId } = data
        const userId = context.auth!.uid!

        // Load ceremony + the contributor's participant record.
        const ceremonyDoc = await getDocumentById(commonTerms.collections.ceremonies.name, ceremonyId)
        if (!ceremonyDoc.data()) logAndThrowError(COMMON_ERRORS.CM_INEXISTENT_DOCUMENT_DATA)
        const { title: ceremonyName, prefix: ceremonyPrefix } = ceremonyDoc.data()!

        // Cosmetic identity from the Firebase Auth record — NOT client-supplied.
        const userRecord = await admin.auth().getUser(userId)
        const contributorIdentifier = userRecord.displayName || userId

        // Build the attestation from the SERVER-AUTHORITATIVE hashes. Walk circuits in order; for each,
        // look up THIS participant's own valid contribution document (one per circuit) and read the
        // authoritative files.lastZkeyBlake2bHash from it. This maps each circuit to its own hash
        // (no shared/duplicated match across circuits).
        let attestation = getPublicAttestationPreambleForContributor(contributorIdentifier, ceremonyName, false)

        const circuits = await getCeremonyCircuits(ceremonyId)
        const firestore = admin.firestore()
        let validContributions = 0

        for (const circuit of circuits) {
            const { sequencePosition, prefix } = circuit.data()

            const contribSnap = await firestore
                .collection(getContributionsCollectionPath(ceremonyId, circuit.id))
                .where("participantId", "==", userId)
                .where("valid", "==", true)
                .get()

            if (contribSnap.empty) continue // no valid contribution by this participant for this circuit
            const cData = contribSnap.docs[0].data()

            const authoritativeHash = cData.files?.lastZkeyBlake2bHash
            if (!authoritativeHash) continue

            const { zkeyIndex } = cData
            attestation = `${attestation}\n\nCircuit # ${sequencePosition} (${prefix})\nContributor # ${
                zkeyIndex > 0 ? Number(zkeyIndex) : zkeyIndex
            }\n${authoritativeHash}`
            validContributions += 1
        }

        if (validContributions === 0) {
            printLog(`publishAttestation: no valid contributions found for participant ${userId} (${ceremonyId}).`, LogLevel.ERROR)
            logAndThrowError(SPECIFIC_ERRORS.SE_ATTESTATION_PUBLISH_FAILED)
        }

        // Publish the gist with the BOT token. The two failure modes (GitHub rejected the request vs
        // GitHub unreachable) are distinguished in the SERVER LOGS only (token omitted); the client
        // always receives the same opaque error.
        let gistUrl: string | undefined
        let response: Response
        try {
            response = await fetch("https://api.github.com/gists", {
                method: "POST",
                headers: {
                    authorization: `token ${botToken}`,
                    accept: "application/vnd.github+json",
                    "content-type": "application/json"
                },
                body: JSON.stringify({
                    description: `Attestation for ${ceremonyName} MPC Phase 2 Trusted Setup ceremony`,
                    public: true,
                    files: {
                        [`${ceremonyPrefix}_${commonTerms.foldersAndPathsTerms.attestation}.log`]: {
                            content: attestation
                        }
                    }
                })
            })
        } catch (networkErr: any) {
            // Transport failure — GitHub unreachable. Log WITHOUT the token; surface opaque error.
            printLog(`publishAttestation: GitHub API unreachable: ${networkErr?.message ?? networkErr}`, LogLevel.ERROR)
            logAndThrowError(SPECIFIC_ERRORS.SE_ATTESTATION_PUBLISH_FAILED)
            return // unreachable; logAndThrowError throws
        }

        if (response.status !== 201) {
            // GitHub rejected the request. 401/403 most likely means a bad/expired/under-scoped bot token.
            // Log the STATUS (a diagnostic), never the token and never the full body verbatim.
            const hint = response.status === 401 || response.status === 403 ? " (bot token rejected — check GIST_BOT_TOKEN validity/scope)" : ""
            printLog(`publishAttestation: GitHub gist POST failed with status ${response.status}${hint}.`, LogLevel.ERROR)
            logAndThrowError(SPECIFIC_ERRORS.SE_ATTESTATION_PUBLISH_FAILED)
        }

        gistUrl = (await response.json()).html_url
        if (!gistUrl) {
            printLog("publishAttestation: GitHub returned 201 but no html_url.", LogLevel.ERROR)
            logAndThrowError(SPECIFIC_ERRORS.SE_ATTESTATION_PUBLISH_FAILED)
        }

        printLog(`Published attestation gist for participant ${userId} (ceremony ${ceremonyId}).`, LogLevel.DEBUG)
        return { gistUrl } // ONLY the url leaves the function — never the token, never the raw GitHub body
    })

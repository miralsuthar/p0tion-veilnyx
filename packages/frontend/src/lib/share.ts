/**
 * Build a Twitter/X intent URL for sharing a contribution attestation.
 */
export const buildAttestationTweetUrl = (ceremonyPageUrl: string, attestationUrl: string): string => {
    const text = `Contributed to the @veilnyx_hq trusted setup ceremony. It's only as strong as the people who show up, If you care about ZK, privacy, and open infrastructure, add your piece: ${ceremonyPageUrl}`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`
}

/**
 * Open Twitter/X with a pre-filled attestation share message.
 */
export const openAttestationTweet = (ceremonyId: string, attestationUrl: string): void => {
    if (typeof window === "undefined") return
    const ceremonyPageUrl = window.location.origin
    const tweetUrl = buildAttestationTweetUrl(ceremonyPageUrl, attestationUrl)
    window.open(tweetUrl, "_blank", "noopener,noreferrer")
}

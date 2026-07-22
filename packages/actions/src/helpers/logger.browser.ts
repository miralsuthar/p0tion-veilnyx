// In-memory transcript sink mirroring the winston Logger surface snarkjs uses (.info/.debug/.warn/.error).
// Browser replacement for createCustomLoggerForFile (winston File transport), which is Node-only.
//
// The transcript holds ONLY non-secret material: the static header that the caller writes plus
// snarkjs's public, section-by-section contribution progress and the contribution hash. The
// toxic-waste entropy is NEVER passed to or emitted by this logger — by construction it only ever
// receives the strings snarkjs/the caller choose to log, and snarkjs does not log the entropy.

export type InMemoryTranscriptLogger = {
    logger: {
        info: (m: unknown) => void
        debug: (m: unknown) => void
        warn: (m: unknown) => void
        error: (m: unknown) => void
    }
    /** Return the full transcript text accumulated so far (e.g. to extract the contribution hash). */
    read: () => string
}

/**
 * Create an in-memory transcript logger compatible with snarkjs's logger interface.
 * @returns <InMemoryTranscriptLogger> - the logger plus a read() accessor for its accumulated contents.
 */
export const createInMemoryTranscriptLogger = (): InMemoryTranscriptLogger => {
    const lines: string[] = []
    const append = (m: unknown) => {
        lines.push(typeof m === "string" ? m : String(m))
    }

    return {
        logger: { info: append, debug: append, warn: append, error: append },
        read: () => lines.join("\n")
    }
}

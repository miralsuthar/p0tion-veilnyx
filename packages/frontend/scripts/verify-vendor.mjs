// Complementary build-time integrity check (belt-and-suspenders to the worker's runtime check).
// Catches an accidental or tampered vendored snarkjs bundle BEFORE it ships. This is NOT the primary
// control: it cannot see a post-build hosting swap — that is the worker's runtime fetch-and-verify job.
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"

const EXPECTED = "HLrBpnE0aMqTKCyu06aW2jOHQ9l7ie7Yr4H8RguQHHFDThjEGIlfcVLN+Vd9D4ag"
const path = new URL("../public/vendor/snarkjs-0.7.3.min.js", import.meta.url)

const buf = await readFile(path)
const got = createHash("sha384").update(buf).digest("base64")
if (got !== EXPECTED) {
    console.error(`vendored snarkjs SHA-384 mismatch:\n  expected ${EXPECTED}\n  got      ${got}`)
    process.exit(1)
}
console.log("vendored snarkjs SHA-384 OK")

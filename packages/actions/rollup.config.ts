import * as fs from "fs"
import typescript from "@rollup/plugin-typescript"
import cleanup from "rollup-plugin-cleanup"
import autoExternal from "rollup-plugin-auto-external"

const pkg = JSON.parse(fs.readFileSync("./package.json", "utf-8"))
const banner = `/**
 * @module ${pkg.name}
 * @version ${pkg.version}
 * @file ${pkg.description}
 * @copyright Ethereum Foundation 2022
 * @license ${pkg.license}
 * @see [Github]{@link ${pkg.homepage}}
*/`

const plugins = [
    autoExternal(),
    (typescript as any)({
        tsconfig: "./build.tsconfig.json",
        sourceMap: true
    }),
    cleanup({ comments: "jsdoc" })
]

// Node build (unchanged): CJS + ESM entries used by the CLI and the backend/verification.
const nodeConfig = {
    input: "src/index.ts",
    output: [
        { file: "./dist/index.node.js", format: "cjs", banner, exports: "auto" },
        { file: "./dist/index.mjs", format: "es", banner }
    ],
    external: Object.keys(pkg.dependencies),
    plugins
}

// Browser build: ESM entry imported by the Next.js frontend. Its source (src/index.browser.ts)
// transitively imports only firebase/* + native-fetch code, so the emitted bundle must contain no
// Node builtins (fs/https/os/path/stream) or Node-only deps (winston/mime-types/node-fetch/aws-sdk).
const browserConfig = {
    input: "src/index.browser.ts",
    output: [{ file: "./dist/index.browser.mjs", format: "es", banner }],
    external: Object.keys(pkg.dependencies),
    plugins
}

export default [nodeConfig, browserConfig]

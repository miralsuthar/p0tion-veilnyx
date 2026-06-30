import dotenv from "dotenv"
import { existsSync } from "fs"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

/**
 * Walk up from `startDir` until a directory containing package.json is found.
 */
const findPackageRoot = (startDir: string): string => {
    let dir = startDir
    while (dir !== dirname(dir)) {
        if (existsSync(join(dir, "package.json"))) return dir
        dir = dirname(dir)
    }
    return startDir
}

/**
 * Load environment variables from `.env` at the package root.
 * Also checks `.env` next to the running script (e.g. `dist/.env` when bundled).
 */
export const loadEnv = (): void => {
    const scriptDir = dirname(fileURLToPath(import.meta.url))
    const packageRoot = findPackageRoot(scriptDir)

    dotenv.config({ path: join(packageRoot, ".env") })
    dotenv.config({ path: join(scriptDir, ".env") })
}

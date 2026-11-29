// Which SvelteKit versions remoteQueryAtom supports. Internal: not exported from the package.
import { troubleshooting } from "./troubleshooting.ts";

/**
 * Throws unless `version` is SvelteKit 3. Remote queries keep the state fields and promise that
 * remoteQueryAtom follows from SvelteKit 3.0.0, and SvelteKit 4 may change them.
 */
export const assertSupportedKit = (version: string): void => {
  if (!version.startsWith("3.")) {
    throw new Error(
      `remoteQueryAtom needs SvelteKit 3, with experimental.remoteFunctions turned on, and this app has SvelteKit ${version}. ${troubleshooting("remotequeryatom-needs-sveltekit-3")}`
    );
  }
};

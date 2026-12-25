/**
 * The public half of the release signing key, as 32 raw bytes in base64.
 *
 * THIS IS A PLACEHOLDER. The owner has not approved creating the real release key yet (dev-box rule: ask before creating a key).
 * While the value below is empty, the update check refuses to run and sends nothing. Steps to fill it in: docs/ops/pro-release.md.
 * Only a public key ever belongs in this file. The private half lives in the macOS Keychain, never in the repo.
 */
export const RELEASE_PUBLIC_KEY = "";

// The subprocesses the workers spawn handle untrusted content (pages, PDFs,
// video sites), so they don't inherit the worker's environment and its secrets
// (API keys, storage credentials, ...). They get only what any process needs to
// run, plus the variables the caller passes.
const BASE_ENV_VARS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TZ",
  "LANG",
  "LC_ALL",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  // Custom CAs, e.g. behind a TLS-intercepting proxy.
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_USE_SYSTEM_CA",
];

/** The env options to spread into execa's options. */
export function subprocessEnv(extra: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {};
  for (const name of BASE_ENV_VARS) {
    env[name] = process.env[name];
  }
  // Without extendEnv: false, execa would merge process.env back in.
  return { extendEnv: false, env: { ...env, ...extra } } as const;
}

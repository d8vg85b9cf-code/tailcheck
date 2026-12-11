// Load .env (if present) without dependencies. Node >= 20.12 ships
// process.loadEnvFile; guard so older runtimes / missing file are fine.
// The .env file is git-ignored and must never be committed.
try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // No .env — environment variables (if any) still apply.
}

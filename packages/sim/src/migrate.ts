/**
 * Migration rehearsal. Starts a throwaway PostgreSQL that listens on a private socket only (no
 * network port), stands in for the account service's own pieces (the auth schema and two roles),
 * applies supabase/migrations in order, runs supabase/rls_check.sql, then replays a made-up
 * population's car inserts through the real database rules and compares every answer with the
 * fake backend's. It is skipped, with the reason, when PostgreSQL is not installed. It never reads
 * a key and never connects to a hosted project.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeBackend, calm } from "./backend.ts";
import { Clock } from "./clock.ts";
import { generatePopulation, syntheticVin } from "./population.ts";
import { Rng } from "./rng.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export interface MigrationResult {
  status: "ok" | "failed" | "skipped";
  reason?: string;
  postgres?: string;
  migrations: string[];
  rlsChecks: { name: string; ok: boolean }[];
  differential?: { inserts: number; rejected: number; same: number; different: string[] };
}

function find(tool: string): string | undefined {
  const dirs = [...(process.env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin", ...["17", "16", "15", "14"].map((v) => `/opt/homebrew/opt/postgresql@${v}/bin`), ...["17", "16", "15", "14"].map((v) => `/usr/lib/postgresql/${v}/bin`)];
  return dirs.map((d) => join(d, tool)).find((p) => existsSync(p));
}

const STAND_IN = `
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
create role anon nologin;
create role authenticated nologin;
grant usage on schema public, auth to anon, authenticated;
`;

export async function migrationRehearsal(users = 150): Promise<MigrationResult> {
  const initdb = find("initdb");
  const pgctl = find("pg_ctl");
  const psql = find("psql");
  const empty: MigrationResult = { status: "skipped", migrations: [], rlsChecks: [] };
  if (!initdb || !pgctl || !psql) return { ...empty, reason: "PostgreSQL (initdb, pg_ctl, psql) is not installed. See docs/design/production-simulation.md to run it." };
  const dir = mkdtempSync(join(tmpdir(), "opendiag-pg-"));
  const data = join(dir, "data");
  const sock = join(dir, "s");
  const port = String(55000 + (process.pid % 5000));
  const run = (cmd: string, args: string[], input?: string) => spawnSync(cmd, args, { encoding: "utf8", input, maxBuffer: 64 << 20, env: { ...process.env, PGHOST: sock, PGPORT: port, PGUSER: "sim", PGDATABASE: "postgres" } });
  const out: MigrationResult = { ...empty, status: "failed" };
  const fail = (reason: string): MigrationResult => ({ ...out, reason });
  try {
    const i = spawnSync(initdb, ["-D", data, "-U", "sim", "--auth=trust", "-E", "UTF8", "--no-locale"], { encoding: "utf8" });
    if (i.status !== 0) return fail(`initdb failed: ${i.stderr.slice(0, 300)}`);
    mkdirSync(sock, { recursive: true });
    // No TCP at all: the only way in is a socket inside the scratch folder.
    const s = spawnSync(pgctl, ["-D", data, "-w", "-o", `-c listen_addresses='' -c unix_socket_directories='${sock}' -c port=${port} -c fsync=off`, "-l", join(dir, "log"), "start"], { encoding: "utf8" });
    if (s.status !== 0) return fail(`could not start PostgreSQL: ${(s.stderr || s.stdout).slice(0, 300)}`);
    out.postgres = run(psql, ["-At", "-c", "show server_version"]).stdout.trim();
    const sql = (text: string) => run(psql, ["-v", "ON_ERROR_STOP=1", "-q", "-At", "-F", "|"], text);
    const st = sql(STAND_IN);
    if (st.status !== 0) return fail(`stand-in setup failed: ${st.stderr.slice(0, 300)}`);
    const mdir = join(ROOT, "supabase/migrations");
    for (const f of readdirSync(mdir).filter((x) => x.endsWith(".sql")).sort()) {
      const r = sql(readFileSync(join(mdir, f), "utf8"));
      if (r.status !== 0) return fail(`${f} failed: ${r.stderr.slice(0, 400)}`);
      out.migrations.push(f);
    }
    const rls = sql(readFileSync(join(ROOT, "supabase/rls_check.sql"), "utf8"));
    if (rls.status !== 0) return fail(`rls_check.sql failed: ${rls.stderr.slice(0, 400)}`);
    out.rlsChecks = rls.stdout.split("\n").filter((l) => l.includes("|")).map((l) => ({ name: l.split("|")[0] as string, ok: l.split("|")[1] === "t" }));

    // Differential: the same inserts, in the same order, through the real rules and through the fake.
    const pop = generatePopulation({ seed: 5, users });
    // One person with more cars than the cap allows, so the cap is rehearsed too.
    const heavy = pop.users.find((u) => u.onboarding === "complete");
    if (heavy) {
      const r = new Rng("cap");
      for (let k = 0; k < 22; k++) pop.cars.push({ id: r.uuid(), ownerId: heavy.id, code: "G20", family: "G", model: "320i", year: 2021, fuel: "petrol", tune: "stock", vin: syntheticVin(r, 2021), mess: [] });
    }
    const fake = new FakeBackend(1, calm());
    const clock = new Clock();
    const pgId = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
    const ids = new Map<string, string>();
    const tokens = new Map<string, string>();
    const script: string[] = ["create table sim_answers (n int, state text);", "grant all on sim_answers to authenticated;"];
    for (const [k, u] of pop.users.entries()) {
      ids.set(u.id, pgId(k + 1));
      fake.seedAccount(u.id, u.email, "x", u.createdAt);
      tokens.set(u.id, (await fake.signIn(clock, u.email, "x")).data?.access_token ?? "");
      script.push(`insert into auth.users (id, email) values ('${pgId(k + 1)}', '${u.email}');`);
    }
    const want: string[] = [];
    for (const [n, c] of pop.cars.entries()) {
      const vin = c.vin ? `'${c.vin}'` : "null";
      const vals = `('${c.code}', '${c.model.replace(/'/g, "''")}', ${c.year}, '${c.fuel}', '${c.tune}', ${vin})`;
      script.push(
        "begin;",
        "set local role authenticated;",
        `select set_config('request.jwt.claims', '{"sub":"${ids.get(c.ownerId)}","role":"authenticated"}', true) \\g /dev/null`,
        `do $$ begin insert into vehicles (code, model, year, fuel, tune, vin) values ${vals}; insert into sim_answers values (${n}, 'ok'); exception when others then insert into sim_answers values (${n}, sqlstate); end $$;`,
        "commit;",
      );
      const r = await fake.insertVehicle(clock, tokens.get(c.ownerId), { code: c.code, model: c.model, year: c.year, fuel: c.fuel, tune: c.tune, vin: c.vin ?? null });
      want[n] = r.error ? (r.error.code ?? "?") : "ok";
    }
    const load = sql(script.join("\n"));
    if (load.status !== 0) return fail(`population load failed: ${load.stderr.slice(0, 400)}`);
    const got = new Map(sql("select n, state from sim_answers order by n;").stdout.split("\n").filter(Boolean).map((l) => l.split("|") as [string, string]));
    const different: string[] = [];
    let same = 0;
    for (const [n, c] of pop.cars.entries()) {
      const g = got.get(String(n));
      // The database reports a check failure as 23514 and a duplicate as 23505; the cap raises P0001.
      if (g === want[n]) same++;
      else different.push(`car ${n} (${c.code} ${c.vin ?? "no VIN"}): database ${g}, fake ${want[n]}`);
    }
    out.differential = { inserts: pop.cars.length, rejected: want.filter((w) => w !== "ok").length, same, different: different.slice(0, 20) };
    out.status = out.rlsChecks.every((x) => x.ok) && different.length === 0 ? "ok" : "failed";
    if (out.status === "failed") out.reason = different.length ? "the fake backend disagrees with the real rules" : "a row rule check failed";
    return out;
  } finally {
    spawnSync(pgctl, ["-D", data, "-m", "immediate", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  }
}

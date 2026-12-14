/**
 * Shared setup for the live RLS suites (rls.test.ts, rlsRoles.test.ts):
 * env loading, the seeded test accounts, and one valid probe row per
 * property-era table. Not a test file itself.
 */
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function loadEnvLocal(): Record<string, string> {
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  try {
    const txt = readFileSync(new URL("../../.env.local", import.meta.url), "utf8");
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) env[m[1]] = m[2];
    }
  } catch {
    // no .env.local — suite will skip
  }
  return env;
}

export const env = loadEnvLocal();
export const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
export const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const configured = Boolean(URL_ && ANON);

export const USER_A = "rls-test-a@tillpayday.local";
export const USER_B = "rls-test-b@tillpayday.local";
export const PASSWORD = "RLS-probe-9f2e7c41!"; // throwaway test-only credentials

/**
 * One minimal valid row per table, built in dependency order so foreign keys
 * can reference the rows created before them. `mutate` is a valid column
 * change used to prove cross-user updates bounce; `original` is the value the
 * mutated column must still hold afterwards.
 */
export const FIXTURES: {
  table: string;
  row: (ids: Map<string, string>) => Record<string, unknown>;
  mutate: Record<string, unknown>;
  original: unknown;
}[] = [
  {
    table: "properties",
    row: () => ({ name: "RLS probe", address: "nowhere" }),
    mutate: { name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "units",
    row: (ids) => ({ property_id: ids.get("properties"), label: "RLS probe" }),
    mutate: { label: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "tenants",
    row: () => ({ full_name: "RLS probe" }),
    mutate: { full_name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "leases",
    row: (ids) => ({
      unit_id: ids.get("units"),
      tenant_id: ids.get("tenants"),
      rent_amount: 1,
      start_date: "2020-01-01",
    }),
    mutate: { start_date: "2021-02-02" },
    original: "2020-01-01",
  },
  {
    table: "rent_payments",
    row: (ids) => ({
      property_id: ids.get("properties"),
      lease_id: ids.get("leases"),
      amount: 1,
      paid_date: "2020-01-01",
    }),
    mutate: { paid_date: "2021-02-02" },
    original: "2020-01-01",
  },
  {
    table: "property_expenses",
    row: (ids) => ({
      property_id: ids.get("properties"),
      amount: 1,
      expense_date: "2020-01-01",
      category: "other",
    }),
    mutate: { expense_date: "2021-02-02" },
    original: "2020-01-01",
  },
  {
    table: "mortgages",
    row: (ids) => ({ property_id: ids.get("properties"), lender: "RLS probe" }),
    mutate: { lender: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "mortgage_payments",
    row: (ids) => ({
      mortgage_id: ids.get("mortgages"),
      property_id: ids.get("properties"),
      amount: 1,
      paid_date: "2020-01-01",
    }),
    mutate: { paid_date: "2021-02-02" },
    original: "2020-01-01",
  },
  {
    table: "bookings",
    row: (ids) => ({
      property_id: ids.get("properties"),
      check_in: "2020-01-01",
      check_out: "2020-01-03",
      payout: 1,
    }),
    mutate: { check_in: "2021-01-01" },
    original: "2020-01-01",
  },
  {
    table: "ops_sections",
    row: () => ({ name: "RLS probe" }),
    mutate: { name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "ops_lines",
    row: (ids) => ({ section_id: ids.get("ops_sections"), name: "RLS probe" }),
    mutate: { name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "ops_tasks",
    row: (ids) => ({ line_id: ids.get("ops_lines"), title: "RLS probe" }),
    mutate: { title: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "rent_schedules",
    row: (ids) => ({
      lease_id: ids.get("leases"),
      property_id: ids.get("properties"),
      amount: 1,
      start_date: "2020-01-01",
    }),
    mutate: { start_date: "2021-02-02" },
    original: "2020-01-01",
  },
  {
    table: "property_files",
    row: (ids) => ({
      property_id: ids.get("properties"),
      kind: "rental_report",
      period_start: "2020-01-01",
      storage_path: `rls-probe/${ids.get("properties")}/reports/probe.pdf`,
      file_name: "RLS probe",
    }),
    mutate: { file_name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "stock_accounts",
    row: () => ({ key: "rls-probe", name: "RLS probe" }),
    mutate: { name: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "stock_lots",
    row: (ids) => ({ account_id: ids.get("stock_accounts"), symbol: "CPRT", shares: 1, note: "RLS probe" }),
    mutate: { note: "hijacked" },
    original: "RLS probe",
  },
  {
    table: "stock_dividends",
    row: (ids) => ({
      account_id: ids.get("stock_accounts"),
      symbol: "KO",
      pay_date: "2020-01-01",
      amount: 1,
      source: "manual",
    }),
    mutate: { pay_date: "2021-02-02" },
    original: "2020-01-01",
  },
];


export const USER_TENANT = "rls-test-tenant@tillpayday.local";
export const USER_BOARD = "rls-test-board@tillpayday.local";
export const USER_COMMITTEE = "rls-test-committee@tillpayday.local";

export const mkClient = (): SupabaseClient =>
  createClient(URL_!, ANON!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

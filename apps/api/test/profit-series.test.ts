import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrate.js";
import { pool, closePool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { createModules } from "../src/registry.js";

const bus = new EventBus();
const wiring = createModules(bus);
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await closePool(); });

describe("B2 profit series", () => {
  it("buckets frozen EUR revenue and expenses, skips voided rows, and reports the previous period", async () => {
    const finance = wiring.finance.service;
    const stamp = Date.now();
    const account = await finance.createAccount({ name: `Series ${stamp}`, currency: "EUR" });
    const client = await wiring.projects.service.createClient({ name: `Series client ${stamp}` });
    const project = await wiring.projects.service.createProject({ name: `Series project ${stamp}`, clientId: client.id });
    const make = async (kind: "income" | "expense", category: "rental_revenue" | "purchase", amount: number) => (await finance.createTransaction({ accountId: account.id, projectId: kind === "income" ? project.id : null, kind, category, amount, currency: "EUR" })).id;
    await make("income", "rental_revenue", 300);
    await make("expense", "purchase", 100);
    const voided = await make("income", "rental_revenue", 1000);
    // Pin the rows into a known window regardless of when the test runs.
    const year = 3000 + (stamp % 6900); // a private window per run keeps reruns independent
    const day = `${year}-03-10T12:00:00.000Z`;
    await pool.query(`UPDATE finance.transactions SET created_at=$1 WHERE account_id=$2 AND note IS NULL AND voided_at IS NULL`, [day, account.id]);
    await pool.query(`UPDATE finance.transactions SET created_at=$1 WHERE id=$2`, [day, voided]);
    await pool.query(`UPDATE finance.transactions SET voided_at=now() WHERE id=$1`, [voided]);
    await pool.query(`INSERT INTO finance.transactions (account_id, kind, category, amount, currency, fx_rate_to_eur, amount_eur, created_at) VALUES ($1,'income','rental_revenue',50,'EUR',1,50,$2)`, [account.id, `${year}-03-09T12:00:00.000Z`]);

    const series = await finance.profitSeries({ from: `${year}-03-10T00:00:00.000Z`, to: `${year}-03-12T00:00:00.000Z`, bucket: "day" });
    expect(series.points.length).toBeGreaterThanOrEqual(2);
    const hit = series.points.find(point => point.revenueEUR > 0)!;
    expect(hit).toMatchObject({ revenueEUR: 300, profitEUR: 200, projects: 1 });
    expect(series.total).toMatchObject({ revenueEUR: 300, costEUR: 100, profitEUR: 200 });
    expect(series.previousTotal).toMatchObject({ revenueEUR: 50 });
    const empty = await finance.profitSeries({ from: "2040-01-01T00:00:00.000Z", to: "2040-01-03T00:00:00.000Z", bucket: "day" });
    expect(empty.previousTotal).toBeNull();
    await expect(finance.profitSeries({ from: `${year}-03-12T00:00:00.000Z`, to: `${year}-03-10T00:00:00.000Z`, bucket: "day" })).rejects.toThrow();
  });
});

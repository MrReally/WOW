import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerPlansRoutes } from "../src/modules/plans/routes.js";
import { Plans } from "@sever/contracts";
import { plansMigration } from "../src/modules/plans/migration.js";
import { createPlansService } from "../src/modules/plans/service.js";
import { pool } from "../src/core/db.js";

const file: Plans.PlanFile = JSON.parse(readFileSync(process.argv[2]!, "utf8").replace(/^\uFEFF/,""));
const dir = process.env.SEVER_TEST_PGDATA;
assert(dir && process.env.DATABASE_URL === "postgres://sever@127.0.0.1:55938/postgres");
assert.equal(resolve(dir).toLowerCase(),resolve("../../node_modules/plan-smoke1219/isolated-pg").toLowerCase());
const check = await pool.query("SELECT current_setting('data_directory') AS dir, inet_server_port() AS port, host(inet_server_addr()) AS host");
assert.equal(resolve(check.rows[0].dir).toLowerCase(), resolve(dir).toLowerCase());
assert.equal(check.rows[0].host, "127.0.0.1");
assert.equal(check.rows[0].port, 55938);
await pool.query(plansMigration);
const api = createPlansService(pool);
const projectId = randomUUID(), venueId = randomUUID();
// This export preserves local floor keys but regenerates project IDs as UUIDs.
const base = {...file, elements:file.elements.filter(e => !/^[0-9a-f-]{36}$/i.test(e.id))};
assert.equal(base.elements.length,310);
const extra = structuredClone(base);
extra.name = "Second";
await api.saveVenue(venueId, base, [extra]);
// Use the actual HTTP handler in-process, with a local test identity and the
// model ids / DMX mode pairs recorded in this export. No external connections.
const app = Fastify();
const models = [...new Set(file.elements.flatMap(e => e.modelId ? [e.modelId] : []))].map(id => ({
  id, name:id, attrs:{dmxModes:file.elements.filter(e=>e.modelId===id && e.attrs?.dmxMode)
    .map(e=>({name:e.attrs!.dmxMode,channels:e.attrs!.dmxChannels}))},
}));
registerPlansRoutes(app, {auth: async()=>({permissions:["plans.manage"]})} as Parameters<typeof registerPlansRoutes>[1],
  api, async()=>true, async()=>models as Awaited<ReturnType<Parameters<typeof registerPlansRoutes>[4]>>, async()=>venueId);
async function upload(input:Plans.PlanFile, planId?:string, zoneId?:string) {
  const res = await app.inject({method:"POST",url:"/api/plans/import",payload:{projectId,file:input,planId,zoneId}});
  assert.equal(res.statusCode,200,res.body.slice(0,400));
  return res.json<Plans.PlanDTO>();
}
const first = await upload(file);
const zones = Plans.zonesOf(first);
assert.equal(zones.length, 2);
const main = Plans.zoneView(first);
const out = Plans.portablePlan(main);
const second = await upload(out,first.id);
const again = Plans.portablePlan(Plans.zoneView(second));
const third = await upload(file,second.id,zones[1]!.id);
const roundTrip = await upload(Plans.portablePlan(Plans.zoneView(third,zones[1]!.id)),third.id,zones[1]!.id);
type Node = Plans.PlanFile["elements"][number];
function canonical(nodes:Node[]) {
  const index = new Map(nodes.map(e=>[e.id,e]));
  assert.equal(index.size,nodes.length);
  function vertex(e:Node) {
    const {id,fromId,toId,...data} = e;
    return {...data,x:+e.x.toFixed(2),y:+e.y.toFixed(2),rotation:e.rotation??0,attrs:e.attrs??null};
  }
  const rows=nodes.map(e=>{
    if(e.kind!=="cable") return vertex(e);
    assert(e.fromId && e.toId && e.fromId!==e.toId);
    const a=index.get(e.fromId), b=index.get(e.toId);
    assert(a && b && a.kind!=="cable" && b.kind!=="cable");
    return {...vertex(e),from:vertex(a),to:vertex(b)};
  });
  return rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
const stored = {...main, elements:file.elements.map(e=>({...e,locked:base.elements.includes(e),floorId:base.elements.includes(e)?e.id:null}))} as Plans.PlanDTO;
const layout=Plans.planLayout(stored);
assert.equal(layout.aliases.size,29);
const expected=Plans.outletView(stored);
assert.equal(expected.length,536);
assert.equal(out.elements.filter(e=>e.kind==="cable").length,84);
assert.deepEqual(canonical(out.elements),canonical(Plans.portablePlan({...stored,elements:expected}).elements));
for(const f of [again,...zones.map(z=>Plans.portablePlan(Plans.zoneView(roundTrip,z.id)))]) {
  assert.deepEqual(canonical(f.elements),canonical(out.elements));
}
assert.equal(Plans.zoneView(second,zones[1]!.id).elements.length,base.elements.length);
console.log({base:base.elements.length,dx:layout.dx,dy:layout.dy,versions:roundTrip.version, zones:zones.length, nodes:out.elements.length,cables:84});
// A different circuit and an outlier must survive as independent outlets.
const different = structuredClone(file);
const fixed = different.elements.filter(e => e.kind==="power" && e.attrs?.fixed);
fixed.find(e=>e.label==="3")!.attrs!.phase = "L3";
fixed.find(e=>e.label==="4")!.x += 90;
const negative = await upload(different,roundTrip.id);
const extraNodes = Plans.zoneView(negative).elements.filter(e => e.kind==="power" && ["3","4"].includes(e.label));
assert.equal(extraNodes.length,2);
assert.deepEqual(canonical(Plans.portablePlan(Plans.zoneView(negative,zones[1]!.id)).elements),canonical(out.elements));
console.log("Conflicting phase and position preserved, second zone unchanged");
await app.close();
await pool.end();

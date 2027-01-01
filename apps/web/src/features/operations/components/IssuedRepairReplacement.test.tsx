// @vitest-environment jsdom
import type { Projects } from "@sever/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IssuedRepairReplacement } from "./IssuedRepairReplacement.tsx";
const state=vi.hoisted(()=>({get:{} as Record<string,unknown>,post:vi.fn(async(_p:string,_b:unknown)=>({}))}));
vi.mock("../../../lib/api.ts",async original=>({...await original<typeof import("../../../lib/api.ts")>(),api:{get:(path:string)=>{const value=state.get[path.split("?")[0]!];return value instanceof Error?Promise.reject(value):Promise.resolve(value??[])},post:state.post}}));
const permissions=["operations.view","projects.reservation.manage","warehouse.issue","warehouse.unit.status"];
const ids=["001","002","003","004","005"];
const times={startsAt:"2037-03-10T10:00:00Z",endsAt:"2037-03-11T10:00:00Z"};
const booking={id:"b1",projectId:"p1",modelId:"m1",qty:5,resolvedUnitIds:ids,isReserve:false,...times};
const project={id:"p1",operationStage:"show",status:"in_progress",serviceMode:"full_service",warehouseTurnoverCompletedAt:null,...times} as unknown as Projects.ProjectDTO;
const unit=(id:string,status:string,currentProjectId:string|null,modelId="m1")=>({id,status,currentProjectId,modelId,assetTag:"PAR-"+id,warehouseId:"w1"});
beforeEach(()=>{state.post.mockClear();state.get={"/api/people/me":{permissions},"/api/equipment/units":[...ids.map(id=>unit(id,id==="002"?"in_repair":"on_project","p1")),unit("006","in_stock",null),unit("007","in_stock",null),unit("008","in_stock",null,"other")],"/api/equipment/models":[{id:"m1",trackingMode:"serial",effectiveReservationAssignmentMode:"planning"}],"/api/projects/p1/reservations":[booking],"/api/reservations/overlap":[{...booking,id:"other",projectId:"p2",resolvedUnitIds:["007"]}],"/api/equipment/units/002/repairs":[{status:"open",problem:"Не включается"}]};});
afterEach(cleanup);
const entry=async(p=project)=>{const client=new QueryClient({defaultOptions:{queries:{retry:false}}});render(<QueryClientProvider client={client}><IssuedRepairReplacement project={p}/></QueryClientProvider>);await waitFor(()=>expect(client.isFetching()).toBe(0));return client;};
const open=async()=>{fireEvent.click(await screen.findByRole("button",{name:"Заменить прибор"}));await screen.findByRole("button",{name:"Подтвердить замену"});};
const choose=()=>{fireEvent.change(screen.getByRole("combobox",{name:"Исправный прибор"}),{target:{value:"006"}});};
describe("contextual direct replacement",()=>{
 it.each([390,1440])("one action, no write until physical confirmation and one exact request at %dpx",async width=>{
  Object.defineProperty(window,"innerWidth",{value:width,configurable:true});
  await entry();expect(screen.getAllByRole("button",{name:"Заменить прибор"})).toHaveLength(1);
  await open();expect(screen.queryByText("PAR-007")).toBeNull();expect(screen.queryByText("PAR-008")).toBeNull();expect(state.post).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox",{name:"Причина"}) as HTMLInputElement).value).toBe("Не включается");
  choose();
  const confirm=screen.getByRole("button",{name:"Подтвердить замену"}) as HTMLButtonElement;expect(confirm.disabled).toBe(true);
  for(const title of ["Комплект проверен","В зоне забора","Новый прибор фактически забран","Новый прибор доставлен","Новый прибор установлен"])fireEvent.click(screen.getByRole("checkbox",{name:title}));
  expect(confirm.disabled).toBe(false);fireEvent.click(confirm);
  await waitFor(()=>expect(state.post).toHaveBeenCalledTimes(1));
  expect(state.post.mock.calls[0]![0]).toBe("/api/projects/p1/replace-issued-repair");
  expect(state.post.mock.calls[0]![1]).toMatchObject({modelId:"m1",reservationId:"b1",oldUnitId:"002",newUnitId:"006",expectedStage:"show",expectedAssignedIds:ids,reason:"Не включается",confirmed:{checked:true,packed:true,picked:true,delivered:true,mounted:true,heldInReserve:false}});
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 });
 it("cancellation is read only",async()=>{await entry();await open();choose();fireEvent.click(screen.getByRole("button",{name:"Отмена"}));expect(screen.queryByRole("dialog")).toBeNull();expect(state.post).not.toHaveBeenCalled();});
 it("not shown without permission",async()=>{state.get["/api/people/me"]={permissions:["operations.view"]};await entry();expect(screen.queryByRole("button",{name:"Заменить прибор"})).toBeNull();});
});

import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Equipment, Plans } from "@sever/contracts";

const data=vi.hoisted(()=>{const now="2026-07-17T00:00:00.000Z";const fixture={id:"fixture",planId:"plan",layer:"light",kind:"fixture",label:"BAR1",x:50,y:50,rotation:0,w:null,h:null,fromId:null,toId:null,modelId:"model",unitId:"unit",attrs:{dmxUniverse:1,dmxAddress:101,dmxChannels:16,powerW:200,requiredOutlets:1,note:"Front truss"},createdAt:now};return {now,fixture,mount:vi.fn(),setCurrent:vi.fn(),plan:{canMount:true,id:"plan",projectId:"project",venueId:null,name:"Main stage",version:1,isCurrent:true,stageW:400,stageH:300,createdAt:now,elements:[fixture]},model:{id:"model",typeId:"type",trackingMode:"serial",name:"Robe Bar",manufacturer:"Robe",imageUrl:null,unitCostEUR:0,dailyPriceEUR:0,attrs:{stageSymbol:{shape:"bar",code:"BAR",width:80,height:10,color:"#123456"}},requiredComponentModelIds:[],createdAt:now},unit:{id:"unit",modelId:"model",assetTag:"LIGHT-001",serial:null,status:"on_project",warehouseId:null,zoneId:null,currentProjectId:"project",notes:null,createdAt:now}};});

vi.mock("../src/app/session.ts",()=>({useSession:()=>({can:(key:string)=>key!=="projects.reservation.manage"})}));
vi.mock("../src/features/projects/hooks.ts",()=>({useAllUnits:()=>({data:[data.unit as Equipment.EquipmentUnitDTO],isLoading:false}),useReservations:()=>({data:[],isLoading:false})}));
vi.mock("../src/features/plans/hooks.ts",()=>({
  useProjectVenue:()=>({data:{venueId:null,current:null}}),
  usePlanFiles:()=>({catalog:{},preview:{}}),
  useMountFixture:()=>({mutate:data.mount,reset:vi.fn()}),
  useCurrentPlan:()=>({data:data.plan as Plans.PlanDTO,isLoading:false,error:null,refetch:vi.fn()}),
  usePlanById:(id:string|null)=>({data:id?{...data.plan,id:"old-plan",version:0,isCurrent:false}:undefined,isLoading:false,error:null,refetch:vi.fn()}),
  usePlanOrphans:()=>({data:[],isLoading:false,error:null,refetch:vi.fn()}),
  useCleanupPlanOrphans:()=>({mutate:vi.fn(),isPending:false}),
  usePlanVersions:()=>({data:[{id:"plan",projectId:"project",name:"Main stage",version:1,isCurrent:true,elementCount:1,createdAt:data.now},{id:"old-plan",projectId:"project",name:"Old stage",version:0,isCurrent:false,elementCount:1,createdAt:data.now}]}),
  useProjectModels:()=>({data:[data.model as Equipment.EquipmentModelDTO],isLoading:false,error:null,refetch:vi.fn()}),
  useProjectUnits:()=>({data:[data.unit as Equipment.EquipmentUnitDTO]}),
  useCreatePlan:()=>({mutate:vi.fn(),isPending:false}),useNewVersion:()=>({mutate:vi.fn(),isPending:false}),useSetCurrentPlan:()=>({mutate:data.setCurrent,isPending:false}),useAddElement:()=>({mutate:vi.fn(),isPending:false}),useUpdateElement:()=>({mutate:vi.fn(),isPending:false}),useDeleteElement:()=>({mutate:vi.fn(),isPending:false}),useMoveElements:()=>({mutate:vi.fn(),isPending:false}),
}));

import { portablePlan } from "../src/features/plans/planFile.ts";
import { StagePlanPage } from "../src/features/plans/StagePlanPage.tsx";

describe("stage plan view/edit workflow",()=>{
  it("exports the model reference and DMX snapshot without inventory binding",()=>{
    const plan = {...data.plan, elements:[{...data.fixture,attrs:{...data.fixture.attrs,dmxMode:"Basic"}}]};
    const file = portablePlan(plan as Plans.PlanDTO);
    expect(file.elements[0]).toMatchObject({modelId:"model",label:"BAR1",attrs:{dmxMode:"Basic",dmxChannels:16}});
    expect(file.elements[0]).not.toHaveProperty("unitId");
  });
  it("starts safely in view mode, opens a rich card, and explicitly enters edit mode",async()=>{
    const user=userEvent.setup();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/projects/project/plan"]}><Routes><Route path="/projects/:id/plan" element={<StagePlanPage/>}/></Routes></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("button",{name:"Просмотр"}).className).toContain("is-active");
    expect(screen.queryByText("Добавить на схему")).toBeNull();
    fireEvent.pointerDown(screen.getByText("BAR1"));
    expect(await screen.findByText("Robe Bar")).toBeTruthy();
    expect(screen.getByText("LIGHT-001")).toBeTruthy();
    expect(screen.getByText("U1 · 101–116")).toBeTruthy();
    expect(screen.getByText("Front truss")).toBeTruthy();
    const show = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function() { this.open = true; };
    fireEvent.click(screen.getByText("BAR1", { selector:"text" }));
    const sheet = screen.getByRole("dialog", {name:"Монтаж приборов"});
    expect(sheet.textContent).toContain("Robe Bar");
    expect(sheet.textContent).toContain("101");
    fireEvent.click(screen.getByText("Отметить монтаж"));
    expect(data.mount).toHaveBeenCalledWith({ elementId:"fixture", mounted:true });
    fireEvent(sheet,new Event("close"));
    HTMLDialogElement.prototype.showModal = show;
    await user.click(screen.getByRole("button",{name:"Редактирование"}));
    expect(screen.getByRole("button",{name:"Редактирование"}).className).toContain("is-active");
    expect(screen.getByText("Добавить на схему")).toBeTruthy();
    expect(screen.getByRole("button",{name:"Сохранить изменения"})).toBeTruthy();
  });
  it("opens a historical version without activating it or enabling writes", async () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/projects/project/plan"]}><Routes><Route path="/projects/:id/plan" element={<StagePlanPage/>}/></Routes></MemoryRouter></QueryClientProvider>);
    fireEvent.change(screen.getAllByLabelText("Версия схемы")[0]!, { target: { value: "old-plan" } });
    expect(await screen.findByText("Сделать текущей")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Редактирование" })).toBeNull();
    expect(data.setCurrent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Сделать текущей"));
    expect(data.setCurrent).toHaveBeenCalledWith("old-plan", expect.anything());
  });
});

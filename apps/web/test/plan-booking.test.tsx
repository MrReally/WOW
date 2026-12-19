import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import type { Plans, Projects, Equipment } from "@sever/contracts";
import { StagePlanPage } from "../src/features/plans/StagePlanPage.tsx";
import { reconcile, bookingPeriods } from "../src/features/plans/reconcile.ts";
import { api } from "../src/lib/api.ts";

vi.mock("../src/app/session.ts",()=>({useSession:()=>({can:()=>true})}));
vi.mock("../src/lib/api.ts",()=>({api:{get:vi.fn(),post:vi.fn()}}));
const model={id:"m",name:"K10",manufacturer:"Clay Paky",attrs:{}} as Equipment.EquipmentModelDTO;
const manual={kind:"fixture",layer:"light",label:"Front",modelId:"m",x:50,y:50,rotation:0,id:"one"} as Plans.PlanElementDTO;
const imported={...manual,modelId:null,label:"K10",id:"two"};
const elements=[manual,imported,{...imported,id:"three"}];
const period={startsAt:"2031-01-01T00:00:00Z",endsAt:"2031-01-02T00:00:00Z"};
const row={...period,id:"r",modelId:"m",qty:2} as Projects.ReservationDTO;
describe("plan reconciliation",()=>{
  it("recalculates manual edits and ambiguous imports",()=>{
    expect(reconcile(elements,[model]).needs[0]?.qty).toBe(3);
    expect(reconcile(elements.slice(1),[model]).needs[0]?.qty).toBe(2);
    const other={...model,id:"other"};
    expect(reconcile(elements,[model,other]).unresolved).toEqual([["K10",2]]);
    expect(reconcile([{...manual,modelId:"other"}],[model,other]).needs[0]?.model.id).toBe("other");
    expect(bookingPeriods([row,{...row,startsAt:"2030-12-31T00:00:00Z"}],"m",3,period).map(p=>p.missing)).toEqual([1,1]);
  });

  it("splits editable rows from kits and excludes spares",()=>{
    const group=bookingPeriods([row,{...row,id:"kit",kitReservationId:"kit"},{...row,id:"spare",isReserve:true}],"m",5,period);
    expect(group[0]).toMatchObject({missing:1,choices:[row]});
    expect(bookingPeriods([],"m",3,period)[0]).toMatchObject({...period,missing:3,create:true});
  });

  it.each([0,1])("checks 3 K10 vs 2 via project plan page, free=%i",async free=>{
    const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockImplementation(async path=>{
      if(path.includes("availability?"))return {free};
      if(path.endsWith("/reservations"))return [row];
      if(path.endsWith("/models"))return [model];
      if(path.endsWith("/plan"))return {projectId:"p",id:"plan",name:"Test",stageW:400,stageH:300,
        zones:["main","B"].map(id=>({id,name:id,stageW:400,stageH:300})),
        elements:elements.map((e,i)=>({...e,modelId:"m",zoneId:i===2?"B":"main"}))};
      if(path.endsWith("/p"))return period;
      return [];
    });
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p/plan"]}><Routes>
      <Route path="/projects/:id/plan" element={<StagePlanPage/>}/>
    </Routes></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByText(/Чего не хватает/, {}, { timeout: 6000 }));
    fireEvent.change(screen.getByLabelText("Зона схемы"),{target:{value:"B"}});
    expect((screen.getByLabelText("Зона схемы") as HTMLSelectElement).value).toBe("B");
    const add=await screen.findByText("Добавить +1") as HTMLButtonElement;
    expect(screen.getByText(/на схеме 3, забронировано 2/)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    if(!free){
      fireEvent.click(await screen.findByText("!"));
      expect(screen.getByRole("tooltip").textContent).toContain("свободно 0");
      expect(add.disabled).toBe(true);
    }else{
      await waitFor(()=>expect(add.disabled).toBe(false));
      fireEvent.click(add);
      await waitFor(()=>expect(api.post).toHaveBeenCalledWith("/api/reservations/from-plan",
        {...period,projectId:"p",modelId:"m",reservationId:"r",expectedTotal:2,expectedQty:2,add:1}));
      expect(api.post).toHaveBeenCalledTimes(1);
    }
  });
});

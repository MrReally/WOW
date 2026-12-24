import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Plans } from "@sever/contracts";
import { PlanFiles } from "../src/features/plans/PlanFiles.tsx";
import { platform } from "../src/app/platform/telegram.ts";
import { api } from "../src/lib/api.ts";

vi.mock("../src/app/platform/telegram.ts",()=>({platform:{kind:"pwa",initData:"synthetic"}}));
vi.mock("../src/lib/api.ts",()=>({api:{get:vi.fn(),post:vi.fn()}}));
const actions=[["Скачать шаблон","template"],["Скачать каталог для схемы","catalog"],["Экспорт схемы","stage"],["Скачать план площадки","venue"]] as const;
const saved=HTMLDialogElement.prototype.showModal;
afterEach(()=>{
  HTMLDialogElement.prototype.showModal=saved;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function open(telegram:boolean,pinned=false){
  vi.mocked(api.get).mockImplementation(async path=>path.endsWith("/venue-plan")?
    {venueId:"venue1",current:{version:2,file:Plans.venueCopy(Plans.template)}}:{format:"sever.catalog.v1",models:[]});
  platform.kind=telegram?"telegram":"pwa";
  HTMLDialogElement.prototype.showModal=function(){this.open=true};
  const plan={...Plans.template,baseVersion:pinned?1:null,id:"plan",projectId:"project"} as unknown as Plans.PlanDTO;
  render(<QueryClientProvider client={new QueryClient()}><PlanFiles plan={plan} projectId="project"/></QueryClientProvider>);
  fireEvent.click(screen.getByText("Импорт / экспорт"));
}
it("sends only document selectors in Telegram and reports delivery errors",async()=>{
  open(true);
  for(const [label,kind] of actions){
    vi.mocked(api.post).mockResolvedValueOnce({filename:kind+".sever.json"});
    fireEvent.click(await screen.findByText(label));
    await screen.findByText(kind+".sever.json отправлен в личный чат с ботом");
    expect(api.post).toHaveBeenLastCalledWith("/api/plans/document",{initData:"synthetic",
      document:kind==="catalog"?{kind,projectId:"project"}:kind==="stage"?{kind,projectId:"project",planId:"plan"}:kind==="venue"?{kind,venueId:"venue1",version:2}:{kind}});
  }
  vi.mocked(api.post).mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByText("Скачать шаблон"));
  expect((await screen.findByRole("alert")).textContent).toContain("Проверьте личный чат");
  expect(api.post).toHaveBeenCalledTimes(5);
  expect(api.get).toHaveBeenCalledTimes(1);
});
it("downloads all three files locally in a browser",async()=>{
  const files:string[]=[];
  vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement){files.push(this.download)});
  const revoke=vi.fn();
  vi.stubGlobal("URL",class extends URL {static createObjectURL(){return "blob:test"} static revokeObjectURL=revoke});

  open(false);
  for(const [label,kind] of actions){
    fireEvent.click(await screen.findByText(label));
    await waitFor(()=>expect(files).toContain(kind+".sever.json"));
  }
  expect(api.get).toHaveBeenCalledWith("/api/plans/catalog?projectId=project");
  expect(api.post).not.toHaveBeenCalled();
  await waitFor(()=>expect(revoke).toHaveBeenCalledTimes(actions.length),{timeout:3000});
});

it("requests the pinned document in Telegram even with a newer venue version",async()=>{
  open(true,true);
  vi.mocked(api.post).mockResolvedValueOnce({filename:"venue.sever.json"});
  fireEvent.click(await screen.findByText("Скачать план площадки"));
  await screen.findByText("venue.sever.json отправлен в личный чат с ботом");
  expect(api.post).toHaveBeenCalledWith("/api/plans/document",{initData:"synthetic",
    document:{kind:"venue",projectId:"project",planId:"plan"}});
});

it("accepts only the last file, even across delayed reads, checks and closing",async()=>{
  open(false);
  const input=document.querySelector('input[type=file]')!;
  const select=(text:()=>Promise<string>)=>fireEvent.change(input,{target:{files:[{size:30,text}]}});
  const body=(name:string)=>JSON.stringify({...Plans.template,name});
  const result={errors:[],warnings:[],matched:1};
  let slowRead!:(s:string)=>void;
  let slowCheck!:(s:typeof result)=>void;
  const post=vi.mocked(api.post);
  post.mockImplementationOnce(()=>new Promise(resolve=>{slowCheck=resolve}));
  select(()=>new Promise(resolve=>{slowRead=resolve}));
  select(async()=>body("A"));
  await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
  await act(async()=>slowRead(body("stale")));
  expect(post).toHaveBeenCalledTimes(1);
  let last!:(s:typeof result)=>void;
  post.mockImplementationOnce(()=>new Promise(resolve=>{last=resolve}));
  select(async()=>body("B"));
  await screen.findByText(/B · элементов/);
  await act(async()=>slowCheck(result));
  const submit=()=>screen.getByText("Импортировать как новую версию") as HTMLButtonElement;
  expect(submit().disabled).toBe(true);
  await act(async()=>last(result));
  await waitFor(()=>expect(submit().disabled).toBe(false));
  expect(document.querySelector(".import-preview svg")).toBeTruthy();
  select(()=>new Promise(resolve=>{slowRead=resolve}));
  const dialog=document.querySelector("dialog")!;
  dialog.open=false;
  fireEvent(dialog,new Event("close"));
  fireEvent.click(screen.getByText("Импорт / экспорт"));
  await act(async()=>slowRead(body("closed")));
  expect(post).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/closed · элементов/)).toBeNull();
  expect(screen.queryByText("Импортировать как новую версию")).toBeNull();
});

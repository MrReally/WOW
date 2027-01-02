import { afterEach,describe,expect,it,vi } from "vitest";
import { cleanup,fireEvent,render,screen,waitFor } from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import type {Finance,Projects} from "@sever/contracts";
import type {ReactNode,ComponentProps} from "react";
import {AddTransactionSheet} from "./AddTransactionSheet.tsx";

const mocks=vi.hoisted(()=>({get:vi.fn(),post:vi.fn()}));
vi.mock("../../../lib/api.ts",()=>({api:{get:mocks.get,post:mocks.post},ApiError:class extends Error{status=403}}));
vi.mock("../../../ui-kit/index.ts",()=>({
 Sheet:({open,children}:{open:boolean;children:ReactNode})=>open?<div>{children}</div>:null,
 Field:({label,children}:{label:ReactNode;children:ReactNode})=><label>{label}{children}</label>,
 Input:(props:ComponentProps<"input">)=><input {...props}/>,
 Textarea:(props:ComponentProps<"textarea">)=><textarea {...props}/>,
 Select:({options,...props}:ComponentProps<"select">&{options:{value:string;label:string}[]})=><select {...props}>{options.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select>,
 Button:({block:_,...props}:ComponentProps<"button">&{block?:boolean})=><button {...props}/>,
}));
const account={id:"cash",name:"Synthetic cash",currency:"EUR",balance:100} as Finance.AccountDTO;
const project={id:"project",name:"Synthetic project"} as Projects.ProjectDTO;
const categories=[
 {id:"client-income",name:"Income",semantic:"prepayment",kind:"income",active:true},
 {id:"salary",name:"Salary",semantic:"salary",kind:"expense",active:true},
 {id:"supplier",name:"Supplier",semantic:"other",kind:"expense",active:true},
];
function prepare(){
 mocks.get.mockImplementation(async (path:string)=>{
  if(path==="/api/finance/transaction-categories")return categories;
  if(path==="/api/finance/fx")return [];
  if(path==="/api/backoffice/finance/projects/project/historical-payees")return {assignments:[{id:"assignment",label:"Synthetic employee · Mount",remainingEUR:34}],contractors:[{id:"supplier-id",label:"Synthetic supplier",remainingEUR:20}]};
  throw Error("Unexpected API query "+path);
 });
 mocks.post.mockResolvedValue({id:"synthetic-transaction"});
}
function mount(canBackdate:boolean,acc=account){
 prepare();const qc=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});const onClose=vi.fn();
 const page=(allowed:boolean)=><QueryClientProvider client={qc}><AddTransactionSheet open onClose={onClose} accounts={[acc]} projects={[project]} canManage canBackdate={allowed}/></QueryClientProvider>;
 const view=render(page(canBackdate));return {...view,onClose,change:(allowed:boolean)=>view.rerender(page(allowed))};
}
const fill=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
afterEach(()=>{cleanup();mocks.get.mockReset();mocks.post.mockReset();});
describe("Backoffice date-only entry",()=>{
 it("never exposes historical date control outside the permission-gated backoffice flow",async()=>{
  mount(false);expect(screen.queryByText("Операция задним числом")).toBeNull();
  await waitFor(()=>expect(mocks.get).toHaveBeenCalledWith("/api/finance/transaction-categories"));
  expect(mocks.get.mock.calls.some(c=>String(c[0]).includes("historical-payees"))).toBe(false);
 });
 it("requires date and note, resolves actual assignment, and posts only the dedicated route with stable request key",async()=>{
  const v=mount(true);
  fireEvent.click(screen.getByLabelText("Операция задним числом"));
  fireEvent.change(screen.getAllByRole("combobox")[0]!,{target:{value:"expense"}}); // Label may be localized in the shared form; fallback below on the stable select set.
  // Explicit controls by semantic labels; category request is asynchronous.
  await waitFor(()=>expect(screen.getByRole("option",{name:"Salary"})).toBeTruthy());
  fill("Категория","salary");
  fill("Проект (необязательно)","project");
  await waitFor(()=>expect(screen.getByRole("option",{name:/Synthetic employee/})).toBeTruthy());
  fill("Роль сотрудника","assignment");
  fill("Сумма, EUR","34");
  fireEvent.click(screen.getByRole("button",{name:"Провести"}));
  expect(mocks.post).not.toHaveBeenCalled();
  fill("Дата операции (Белград)","2024-07-15");
  fill("Назначение / комментарий","Confirmed synthetic historical payroll");
  fireEvent.click(screen.getByRole("button",{name:"Провести"}));
  await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
  expect(mocks.post).toHaveBeenCalledWith("/api/backoffice/finance/transactions/backdated",expect.objectContaining({accountId:"cash",projectId:"project",assignmentId:"assignment",amount:34,currency:"EUR",effectiveDate:"2024-07-15",requestKey:expect.any(String)}));
  expect(v.onClose).toHaveBeenCalled();
 });
 it("revocation of the separate permission never silently turns a historical draft into a today transaction",async()=>{
  const v=mount(true);fireEvent.click(screen.getByLabelText("Операция задним числом"));fill("Дата операции (Белград)","2024-07-15");v.change(false);
  fireEvent.click(screen.getByRole("button",{name:"Провести"}));
  expect(mocks.post).not.toHaveBeenCalled();expect(screen.getByRole("alert").textContent).toContain("Недоступно право");
 });
});

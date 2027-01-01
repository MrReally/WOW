
import type { Server } from "node:http";
export type StagingOptions = {dbFile:string;catalog:Array<{id:string;name:string|Record<string,string>;price:number;hidden?:boolean}>;endpoint:string;secret:string;now?:()=>number;transport?:(url:string,init:RequestInit)=>Promise<{status:number}>};
export class StagingSender {constructor(options:StagingOptions);submit(raw:unknown):{accepted:true;duplicate:boolean;orderId:string;total:number};sendOne():Promise<string>;readStatus(id:string):{external_id:string;status:string;attempts:number;due_at:number;last_status:number|null};close():void};
export function stagingHttp(sender:StagingSender,origin:string):Server;

import { expect, it } from "vitest";
import { insertIndex, nearestCard } from "./dropPosition";
it.each([[0,2,false,1],[0,2,true,2],[2,0,false,0],[2,0,true,1],[1,2,false,1],[1,0,true,1]])("from %d insert at %d after=%s",(from,to,after,index)=>{
  expect(insertIndex(from,to,after)).toBe(index);
});
it("finds the tail on the nearest row, including a partial last row",()=>{
  const card=(left,top)=>({getBoundingClientRect:()=>({left,top,right:left+60,bottom:top+30})});
  const children=[card(0,0),card(64,0),card(0,34)];
  expect(nearestCard({children},120,40)).toBe(children[2]);
  expect(nearestCard({children},63,11)).toBe(children[1]);
});

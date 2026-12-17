// One moving surface. The controls retain their native hit areas and keyboard semantics.
export function attachGlass(group) {
  let previous, frame, settleTimer, lastBox;
  function place(animate) {
    const item = group.querySelector(':scope > :is([aria-selected="true"],[aria-pressed="true"],[data-chosen="true"])');
    if (!item || !item.offsetWidth) {
      group.removeAttribute("data-glass");
      group.removeAttribute("data-glass-moving");
      previous = null;
      lastBox = null;
      return;
    }
    const box = [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight];
    if (previous === item && box.every((v,i)=>v === lastBox[i])) return;
    const moving = animate && previous && previous !== item && box[1] === lastBox[1];
    group.dataset.glass = moving ? "slide" : "still";
    clearTimeout(settleTimer);
    if (moving) {
      group.dataset.glassMoving = "true";
      settleTimer = setTimeout(() => {
        delete group.dataset.glassMoving;
      }, 360);
    } else {
      delete group.dataset.glassMoving;
    }
    ["x","y","w","h"].forEach((k,i)=>group.style.setProperty("--pane-"+k,box[i]+"px"));
    previous = item;
    lastBox = box;
  }
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(()=>place(false)) : null;
  function observe() {
    resize?.disconnect();
    resize?.observe(group);
    for (const child of group.children) resize?.observe(child);
  }
  const changes = new MutationObserver(records=>{
    if (records.some(r=>r.type==="childList")) observe();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(()=>place(true));
  });
  changes.observe(group,{subtree:true,childList:true,attributes:true,
    attributeFilter:["aria-pressed","aria-selected","data-chosen"]});
  observe();
  place(false);
  return ()=>{
    resize?.disconnect();
    changes.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(settleTimer);
    delete group.dataset.glassMoving;
  };
}

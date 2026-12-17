import { useState } from "react";
import { previewUrl } from "./localPreviews.js";
import { Box } from "lucide-react";

import { imageUrlForWear } from "../demo-analysis/cosmetics/cosmeticsCatalog.js";

export function defaultWear(item) {
  const min = Number(item?.wear_min ?? 0);
  const max = Number(item?.wear_max ?? 1);
  return Math.min(max, Math.max(min, 0.07));
}

/** Catalogue art, upgraded to the local Pro thumbnail when the item has one. */
export default function WorkshopItemImage({ item, wear, className = "", catalogOnly = false }) {
  const [failed, setFailed] = useState(null);
  const shownWear = wear ?? item?.paint_wear ?? defaultWear(item);
  const original = imageUrlForWear(item?.image_url, shownWear, item);
  const local = previewUrl(original);
  const source = failed === original ? "" : failed === local ? original : local;
  return <>
    {source ? <img src={source} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(source)} className={`object-contain ${className}`} />
      : <span className={`flex items-center justify-center text-cs2-text-muted ${className}`}><Box className="h-8 w-8 opacity-45" /></span>}
  </>;
}

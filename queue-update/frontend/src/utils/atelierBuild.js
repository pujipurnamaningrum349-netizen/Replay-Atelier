// Desktop features are independent of the public release tag.
export function isAtelierBuild() {
  if (typeof __REPLAY_ATELIER__ !== "undefined") return __REPLAY_ATELIER__;
  return typeof __APP_VERSION__ === "string" && __APP_VERSION__.includes("-atelier.");
}

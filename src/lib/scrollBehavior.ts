/** "smooth", unless the person has asked for less motion. CSS can't
 *  override a `behavior` passed from script, so every smooth scroll asks this. */
export function scrollBehavior(): ScrollBehavior {
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return reduce ? "auto" : "smooth";
}

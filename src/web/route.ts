/**
 * The web app's pages, in the address's fragment (`#/songs/abc`) so the app
 * is a static site with one page and the back button works.
 */

import { useEffect, useState } from "react";

export type Route =
  | { page: "songs" }
  | { page: "song"; id: string; key: string | null; from?: string | null; item?: string | null }
  | { page: "edit-song"; id: string | null; from?: string | null; item?: string | null }
  | { page: "services" }
  | { page: "service"; id: string; created?: boolean }
  | { page: "account" }
  | { page: "live" };

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(decodePart);
  const q = new URLSearchParams(query);
  switch (parts[0]) {
    case "songs":
      if (parts[1] === "new") return { page: "edit-song", id: null };
      if (parts[1] && parts[2] === "edit") return { page: "edit-song", id: parts[1], from: q.get("from"), item: q.get("item") };
      if (parts[1]) return { page: "song", id: parts[1], key: q.get("key"), from: q.get("from"), item: q.get("item") };
      return { page: "songs" };
    case "services":
      return parts[1]
        ? { page: "service", id: parts[1], created: q.get("new") === "1" }
        : { page: "services" };
    case "account":
      return { page: "account" };
    case "live":
      return { page: "live" };
    default:
      return { page: "services" };
  }
}

export function href(route: Route): string {
  switch (route.page) {
    case "songs":
      return "#/songs";
    case "song": {
      return `#/songs/${encodeURIComponent(route.id)}${place(route)}`;
    }
    case "edit-song":
      return route.id ? `#/songs/${encodeURIComponent(route.id)}/edit${place(route)}` : "#/songs/new";
    case "services":
      return "#/services";
    case "service":
      return `#/services/${encodeURIComponent(route.id)}${route.created ? "?new=1" : ""}`;
    case "account":
      return "#/account";
    case "live":
      return "#/live";
  }
}

/** The key a song was opened in, or the service it was opened from. */
function place({ key, from, item }: { key?: string | null; from?: string | null; item?: string | null }): string {
  const q = new URLSearchParams();
  if (key) q.set("key", key);
  if (from) q.set("from", from);
  if (from && item) q.set("item", item);
  const query = q.toString(); // not `.size`: Safari before 17 lacks it
  return query ? `?${query}` : "";
}

/** A malformed escape (`%E0`) is kept as typed rather than crashing the page. */
function decodePart(p: string): string {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

export function go(route: Route, replace = false): void {
  if (replace) window.location.replace(href(route));
  else window.location.hash = href(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

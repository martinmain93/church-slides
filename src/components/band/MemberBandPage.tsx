/**
 * The band page with no band link. Members follow their organization's
 * service in the web app, where they also practise it (one band chart:
 * docs/roadmap/BAND_CHART.md), so this page sends them there.
 */

import { useEffect } from "react";

import { retireBandPageSignIn, webAppLiveUrl } from "@/lib/band/memberSignIn";

export function MemberBandPage() {
  const target = webAppLiveUrl();
  useEffect(() => {
    // A sign-in kept here from before goes first: the web app has its own.
    void retireBandPageSignIn().finally(() => window.location.replace(target));
  }, [target]);
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center text-foreground">
      <p className="max-w-sm text-sm text-muted-foreground">
        Follow your organization&apos;s service in the Church Slides web app, or open the band link from whoever runs the slides.
      </p>
      <a href={target} className="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted" data-testid="open-web-app">
        Open Church Slides
      </a>
    </div>
  );
}

/** What Ask reads when someone asks how to do something in the app. */
import { describe, expect, it, vi } from "vitest";

import { help } from "@/help/ask";
import { helpUrl } from "@/lib/siteLinks";

const first = (question: string) => help(question).split("\n")[0];

describe("help for Ask", () => {
  it.each([
    ["how do I get the band screen on my iPad", "Band and leader screens"],
    ["how do I add someone to the team", "Add people to your organization"],
    ["make the font bigger", "How the slides look"],
    ["how do I blank the screen", "Keys and clickers"],
    ["transpose a song", "Chords and keys"],
    ["the AI isn't listening to the microphone", "Let the AI change the slides"],
    ["show a bible verse", "Bible passages and text slides"],
    ["where did all my songs go", "My songs are missing"],
    ["how do I practise at home", "Practise at home"],
    ["does it work on windows", "What computer do I need?"],
    ["nothing is showing on the projector", "Nothing on the projector"],
    ["the slides are behind the singing", "The slides aren't following"],
    ["how do I start a service", "Start a service"],
    ["skip the third verse this week", "Change a song for one service"],
    ["what file types can I import", "Which files can I import?"],
    ["the tablet can't connect", "A tablet won't connect"],
    ["move my songs to a new laptop", "Use another computer"],
    ["use a presenter remote", "Keys and clickers"],
    ["put the songs in order for sunday", "Build the order of service"],
    ["change the background colour", "How the slides look"],
    ["ask for a verse by voice", "Ask for a slide out loud"],
  ])("answers “%s”", (question, title) => {
    expect(first(question)).toBe(title);
  });

  it("gives the steps, the folded parts of the best match, and the full article's address", () => {
    const answer = help("how do I get the band screen on my iPad");
    expect(answer).toContain("Turn on band screens");
    expect(answer).toContain("Links that work from anywhere");
    expect(answer).toMatch(/Full article: https:\/\/churchslides\.app\/docs\/\S*band-and-leader-screens\//);
  });

  it("says which device the steps are for, from the app they're in", () => {
    const start = "how do I start a service";
    expect(help(start, "web")).toContain("Not in the web app, except where it says so: these steps are for the slides computer");
    expect(help(start, "web")).toContain("They're using the web app");
    expect(help(start, "desktop").split("\n")[1]).toMatch(/^On the slides computer\./);
    expect(help("how do I get the band screen on my iPad", "web")).toContain("in the web app under Account");
    expect(help("how do I practise at home", "desktop").split("\n")[1]).toContain("Not in the desktop app: these steps are for the web app");
    expect(help("how do I practise at home", "web").split("\n")[1]).toMatch(/^On the web app\./);
    expect(help("how do I add someone to the team", "web").split("\n")[1]).toMatch(/^On the slides computer or the web app\./);
  });

  it("offers the next best too", () => {
    const answer = help("how can I import my songs from ProPresenter");
    expect(answer).toContain("Bring your songs in\n");
    expect(answer).toContain("Which files can I import?\n");
  });

  it("leaves out technical details and markup", () => {
    const answer = help("how do I get the band screen on my iPad");
    expect(answer).not.toContain("7777");
    expect(answer).not.toMatch(/\*\*|:::|\.md\)|!\[/);
  });

  it("warns against guessing even when something loosely fits", () => {
    expect(help("how do I set a countdown timer before church")).toContain("don't guess");
  });

  it("opens the desktop app's own version, and the newest elsewhere", () => {
    vi.stubEnv("VITE_APP_VERSION", "0.6.2");
    expect(helpUrl("quickstart")).toBe("https://churchslides.app/docs/quickstart/");
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    expect(helpUrl("quickstart")).toBe("https://churchslides.app/docs/0.6/quickstart/");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("says so when it has nothing, rather than guessing", () => {
    expect(help("wifi password for the xylophone tuner")).toContain("Nothing in the help fits");
    expect(help("zzz")).toContain("don't guess");
  });
});

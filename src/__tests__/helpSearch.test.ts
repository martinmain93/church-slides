/** The help's search: what people type finds the article they'd want. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { answersIn, parseArticle, plainText } from "@/help/article";
import { helpSearch, oneLetterOff, wordsOf } from "@/help/search";

const folder = join(__dirname, "../../docs/help");
const search = helpSearch(
  readdirSync(folder)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => {
      const a = parseArticle(f.slice(0, -3), readFileSync(join(folder, f), "utf8"));
      return { slug: a.slug, title: a.title, tab: "", summary: a.summary, words: a.words, answers: answersIn(a.body), text: plainText(a.body) };
    }),
);
const found = (typed: string) => search(typed).map((e) => e.slug);

describe("help search", () => {
  // [typed, the article wanted among the first three]
  it.each([
    ["how do I get started", "quickstart"],
    ["projector is blank", "nothing-on-the-projector"],
    ["black screen", "nothing-on-the-projector"],
    ["ipad wont connect", "a-tablet-will-not-connect"],
    ["propresenter", "bring-your-songs-in"],
    ["pdf import", "bring-your-songs-in"],
    ["what files", "which-files-can-i-import"],
    ["how do i make the words bigger", "how-the-slides-look"],
    ["change the font", "how-the-slides-look"],
    ["clicker", "keys-and-clickers"],
    ["transpose", "chords-and-keys"],
    ["capo", "practise-at-home"],
    ["add a bible verse", "bible-passages-and-text-slides"],
    ["announcements", "bible-passages-and-text-slides"],
    ["repeat the chorus", "change-a-song-for-one-service"],
    ["where are my songs", "my-songs-are-missing"],
    ["invite someone", "add-people"],
    ["ai is on the wrong slide", "slides-are-not-following"],
    ["microphone", "let-the-ai-change-the-slides"],
    ["do i need a mac", "what-computer-do-i-need"],
    ["is it free", "quickstart"],
    ["does it work offline", "what-computer-do-i-need"],
    ["ccli", "bring-your-songs-in"],
    ["new laptop", "use-another-computer"],
    ["practice at home", "practise-at-home"],
    ["last week's service", "build-a-service"],
    ["undo what ask did", "ask-the-assistant"],
    ["say go to the chorus", "ask-for-a-slide-out-loud"],
    ["start the service", "start-a-service"],
    ["musicians", "band-and-leader-screens"],
    ["app won't open", "quickstart"],
    ["slides wont change", "slides-are-not-following"],
    ["screen went blank by itself", "let-the-ai-change-the-slides"],
    ["mirror", "nothing-on-the-projector"],
    ["streaming", "start-a-service"],
    ["escape", "keys-and-clickers"],
    ["announcments", "bible-passages-and-text-slides"],
  ])("%s", (typed, slug) => {
    expect(found(typed).slice(0, 3)).toContain(slug);
  });

  it("finds an article before the word is finished", () => {
    expect(found("proj")).toContain("nothing-on-the-projector");
    expect(found("transp")[0]).toBe("chords-and-keys");
  });

  it("forgives one wrong letter", () => {
    expect(found("projecter")).toContain("nothing-on-the-projector");
    expect(found("micrphone")).toContain("let-the-ai-change-the-slides");
    expect(found("propresentr")).toContain("bring-your-songs-in");
  });

  it("offers six at most, and nothing for nonsense or an empty box", () => {
    expect(found("service").length).toBe(6);
    expect(found("xqzzvv")).toEqual([]);
    expect(found("  ")).toEqual([]);
  });

  it("knows when words are one letter apart", () => {
    expect(["chord", "chrod", "chor", "chords", "chard"].every((w) => oneLetterOff("chord", w))).toBe(true);
    expect(oneLetterOff("chord", "chart")).toBe(false);
    expect(oneLetterOff("band", "hands")).toBe(false);
  });

  it("reads Wi-Fi, accents and apostrophes the way they're typed", () => {
    expect(wordsOf("The Wi-Fi won’t résumé")).toEqual(["the", "wifi", "wont", "resume"]);
  });
});

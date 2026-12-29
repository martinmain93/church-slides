/* The homepage's picture: a screen, the sound, and the words as they're heard.

   Everything is laid out along one line of time. The sound and the words move
   left together under a yellow line, which is now: the word under it is the
   one being sung, and a slide changes when its last word has gone by. */
(function () {
  var scene = document.getElementById("scene");
  if (!scene || !scene.animate) return; // The still picture in the page is enough.

  var SPEED = 72; // Pixels a second: about as fast as a hymn is sung.
  var STEP = 4; // Pixels from one bar of the sound to the next.

  // What happens, in order: a slide being sung, the band playing on alone, the
  // screen going blank, and someone asking for a song. Hymns anyone may use.
  var SERVICE = [
    { slide: ["Amazing grace! How sweet the sound", "That saved a wretch like me!"] },
    { slide: ["I once was lost, but now am found;", "Was blind, but now I see."] },
    { notes: 3 },
    { slide: ["’Twas grace that taught my heart to fear,", "And grace my fears relieved;"] },
    { slide: ["How precious did that grace appear", "The hour I first believed."], last: true },
    { notes: 5 },
    { blank: true },
    { notes: 7 },
    { said: "“Let’s go to It Is Well With My Soul”" },
    { notes: 3 },
    { slide: ["When peace, like a river, attendeth my way,", "When sorrows like sea billows roll;"] },
    { slide: ["Whatever my lot, Thou hast taught me to say,", "It is well, it is well with my soul."] },
    { slide: ["It is well with my soul,", "It is well, it is well with my soul."] },
    { notes: 3 },
    { slide: ["Though Satan should buffet, though trials should come,", "Let this blest assurance control,"] },
    { slide: ["That Christ hath regarded my helpless estate,", "And hath shed His own blood for my soul."] },
    { slide: ["It is well with my soul,", "It is well, it is well with my soul."], last: true },
    { notes: 5 },
  ];

  var screen = scene.querySelector(".scene-screen");
  var wave = scene.querySelector(".scene-wave");
  var words = scene.querySelector(".scene-words");
  var pause = document.getElementById("scene-pause");
  var reset = document.getElementById("scene-reset");
  var moving = [];
  var sung = []; // Each word: where it starts and ends, and its two copies.
  var changes = []; // Where the screen changes, and to which slide (-1 is blank).
  var slides = [];
  var on = false;

  function el(tag, className, text) {
    var made = document.createElement(tag);
    if (className) made.className = className;
    if (text) made.textContent = text;
    return made;
  }
  // The same wobble every time, so the sound never looks different on a reload.
  function noise(n) {
    var x = Math.sin(n * 127.1) * 43758.5453;
    return x - Math.floor(x);
  }
  function heard(line) {
    return line.replace(/[^A-Za-z’ ]/g, "").toLowerCase().replace(/\bi\b/g, "I");
  }

  /** The words and notes in order. What the screen does goes on the word or
   * note it happens after. */
  function transcript() {
    var strip = el("div", "scene-strip");
    var order = SERVICE.filter(function (s) { return s.slide; });
    function add(line, className) {
      line.split(" ").forEach(function (word) { strip.append(el("span", className, word)); });
      strip.lastChild.classList.add("ends-line");
    }
    var n = 0;
    SERVICE.forEach(function (step) {
      if (step.slide) {
        step.slide.forEach(function (line) { add(heard(line), "word"); });
        n++;
        // Straight to the next slide, unless the song is over: the next one
        // waits to be asked for, and the first comes round with the loop.
        if (!step.last) strip.lastChild.dataset.then = n;
      } else if (step.said) {
        add(step.said, "word said");
        strip.lastChild.dataset.then = n;
      } else if (step.blank) {
        strip.lastChild.dataset.then = -1;
      } else {
        for (var i = 0; i < step.notes; i++) strip.append(el("span", "note", i % 2 ? "♫" : "♪"));
      }
    });
    order.forEach(function (step) {
      var slide = el("p");
      slide.append(step.slide[0], el("br"), step.slide[1]);
      slides.push(slide);
    });
    return strip;
  }

  /** How loud it is at each point: a word starts strong and dies away, talking
   * is quieter than singing, the band alone quieter still, and a breath is
   * nearly silent. */
  function sound(strip, width) {
    var loud = [];
    for (var x = 0; x < width; x += STEP) loud.push(0.07);
    [].forEach.call(strip.children, function (span, w) {
      var note = span.classList.contains("note");
      var said = span.classList.contains("said");
      // The last word of a line is held.
      var length = span.offsetWidth + (note ? 34 : said ? 0 : span.classList.contains("ends-line") ? 18 : 3);
      var peak = note ? 0.26 : (0.6 + 0.4 * noise(w + 1)) * (said ? 0.55 : 1);
      for (var i = Math.floor(span.offsetLeft / STEP); i * STEP < span.offsetLeft + length && i < loud.length; i++) {
        var at = Math.max(0, i * STEP - span.offsetLeft) / length;
        var shape = Math.min(1, at * 7 + 0.25) * Math.pow(1 - at, note ? 0.8 : 0.55);
        loud[i] = Math.max(loud[i], peak * shape * (0.62 + 0.38 * noise(i * 1.7)));
      }
    });
    var d = "";
    loud.concat(loud, loud).forEach(function (l, i) {
      var h = Math.max(1, l * 25);
      d += "M" + (i * STEP + 2) + " " + (28 - h).toFixed(1) + "v" + (2 * h).toFixed(1);
    });
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", 3 * width);
    svg.setAttribute("height", 56);
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }

  function build() {
    words.replaceChildren();
    var strip = transcript();
    words.append(strip);
    // A whole number of bars, so the loop has no seam.
    var width = Math.ceil(strip.offsetWidth / STEP) * STEP;
    strip.style.width = width + "px";
    var svg = sound(strip, width);
    // Three times over: the end of the last time round is still leaving as this
    // one starts, and the start of the next is coming in as it ends.
    var again = strip.cloneNode(true);
    words.append(again, strip.cloneNode(true));
    wave.replaceChildren(svg);
    screen.replaceChildren.apply(screen, slides);

    [].forEach.call(strip.children, function (span, i) {
      var end = span.offsetLeft + span.offsetWidth;
      if (span.classList.contains("word")) sung.push({ from: span.offsetLeft, to: end, copies: [span, again.children[i]] });
      if (span.dataset.then) changes.push({ at: end, slide: +span.dataset.then });
    });

    var time = { duration: (width / SPEED) * 1000, iterations: Infinity };
    [words, svg].forEach(function (strip) {
      strip.style.marginLeft = -width + "px";
      moving.push(strip.animate([{ transform: "translateX(0)" }, { transform: "translateX(" + -width + "px)" }], time));
    });
    moving.forEach(function (m) { m.pause(); });
  }

  /** Mark the word under the line, and show the slide it belongs to. */
  function show() {
    var at = ((moving[0].currentTime % moving[0].effect.getTiming().duration) / 1000) * SPEED;
    sung.forEach(function (w) {
      var now = at >= w.from - 2 && at < w.to + 2;
      w.copies.forEach(function (c) { c.classList.toggle("now", now); });
    });
    var slide = 0;
    changes.forEach(function (c) { if (at >= c.at) slide = c.slide; });
    slides.forEach(function (s, i) { s.classList.toggle("on", i === slide); });
  }
  function tick() {
    if (!on) return;
    show();
    requestAnimationFrame(tick);
  }
  function go(to) {
    moving.forEach(function (m) { m.currentTime = (to / SPEED) * 1000; });
    show();
  }
  function run(play) {
    on = play;
    moving.forEach(function (m) { if (on) m.play(); else m.pause(); });
    pause.textContent = on ? "Pause" : "Play";
    if (on) requestAnimationFrame(tick);
  }

  // The words are measured, so the typeface has to be here first.
  (document.fonts ? document.fonts.load("400 16px 'Instrument Sans Variable'") : Promise.resolve()).catch(function () {}).then(function () {
    scene.classList.add("ready"); // First: it lays the words out in one line.
    build();
    // Asked for less motion: it stays still, on a word, until they press Play.
    var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    go(still ? sung[3].from + 10 : 0);
    run(!still);
    pause.hidden = reset.hidden = false;
    pause.addEventListener("click", function () { run(!on); });
    reset.addEventListener("click", function () { go(0); });
  });
})();

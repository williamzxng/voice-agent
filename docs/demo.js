// Static replay only. Both voices are synthetic and the tool outputs are fixed.
const examples = {
  compound: {
    question: "Forty-five thousand plus ten plus five plus a thousand times by ten.",
    tool: "Calculator",
    result: "45,000 + 10 + 5 + (1,000 × 10) = 55,015",
    reply: "Multiply 1,000 by 10 first. That’s 10,000. Add 45,000, 10 and 5, and you get 55,015.",
  },
  weather: {
    question: "Check the current temperature in Sydney, Australia.",
    tool: "Weather",
    result: "Sydney, Australia · Clear sky · 26.5 °C (sample)",
    reply: "In this example, Sydney is clear and it’s 26.5 degrees Celsius.",
  },
  largeAmount: {
    question: "Convert 25,000 Australian dollars to US dollars.",
    tool: "Currency",
    result: "AUD 25,000 × 0.64737 = USD 16,184.25 (sample rate)",
    reply: "At the sample rate, that’s 16,184 US dollars and 25 cents.",
  },
};

const find = selector => document.querySelector(selector);
const play = find("#play");
const choices = document.querySelectorAll("[data-sample]");
const audio = new Audio();
let sample, part, state;

document.querySelectorAll(".wave").forEach((wave, side) => {
  for (let i = 0; i < 42; i++) {
    const bar = document.createElement("i");
    const x = i / 41;
    const envelope = 0.16 + 0.84 * Math.sin(6.7 * x + side * 1.6) ** 2;
    const variation = 0.33 + 0.67 * Math.sin(235 * x + side) ** 2;
    bar.style.height = 4 + 96 * envelope * variation * x ** 1.25 + "%";
    bar.style.opacity = 0.2 + 0.72 * x;
    bar.style.animationDelay = -i * 0.19 + "s";
    wave.append(bar);
  }
});

function render(next, status, label) {
  state = next;
  find("#status").textContent = status;
  const playing = state === "playing";
  document.body.classList.toggle("playing", playing);
  for (const id of ["question", "reply"]) {
    find("#" + id).classList.toggle("active", playing && part === id);
  }
  play.hidden = state === "confirm";
  find("#decision").hidden = !play.hidden;
  find("#play span").textContent = label;
  find("#play path").setAttribute("d", playing ? "M2 1h4v14H2z M10 1h4v14h-4z" : "M2 1L15 8L2 15Z");
}

function transcript() {
  const example = examples[sample];
  find("#question p").textContent = example.question;
  find("#tool h2").textContent = example.tool;
  find("#tool p").textContent = example.result;
  find("#reply p").textContent = example.reply;
}

function select(name) {
  audio.pause();
  sample = name;
  part = "question";
  for (const button of choices) {
    button.setAttribute("aria-pressed", String(button.dataset.sample === name));
  }
  transcript();
  if (sample === "weather") {
    find("#tool p").textContent = "Play the clip to try the approval prompt. No location is sent.";
    find("#reply p").textContent = "Waiting for your decision.";
  }
  render("ready", "Audio demo", "Play conversation");
}

async function speak(segment) {
  if (segment) {
    part = segment;
    audio.src = "./audio/" + sample + "-" + part + ".wav";
  }
  render("playing", part === "question" ? "Listening" : "Speaking", "Pause");
  try {
    await audio.play();
  } catch (error) {
    if (error.name === "AbortError") return; // Paused or switched example.
    render("paused", "Audio unavailable. Read the transcript below.", "Retry audio");
  }
}

audio.onended = () => {
  if (part === "reply") {
    render("done", "Conversation complete", "Replay");
  } else if (sample === "weather") {
    render("confirm", "Allow a simulated Sydney lookup?", "");
    find("#allow").focus({ preventScroll: true });
  } else {
    speak("reply");
  }
};
play.onclick = () => {
  if (state === "playing") {
    audio.pause();
    render("paused", "Paused", "Resume");
  } else if (state === "paused") {
    speak();
  } else {
    select(sample);
    speak("question");
  }
};
find("#allow").onclick = () => {
  transcript();
  speak("reply");
  play.focus({ preventScroll: true });
};
find("#deny").onclick = () => {
  find("#tool p").textContent = "Declined · No lookup performed";
  find("#reply p").textContent = "I’ll skip the weather check.";
  render("done", "Lookup declined", "Replay");
  play.focus({ preventScroll: true });
};
for (const button of choices) button.onclick = () => select(button.dataset.sample);
select("compound");

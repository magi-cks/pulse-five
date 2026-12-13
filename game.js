"use strict";

const ui = Object.fromEntries(Array.from(document.querySelectorAll("[id]"), node => [node.id, node]));
const canvas = ui.highway;
const playfield = ui.playfield;
const graphics = canvas.getContext("2d");
const colors = ["#88d8ff", "#bfadff", "#88d8ff", "#a4f4db", "#88d8ff", "#bfadff", "#88d8ff"];
const chartMode = ui["chart-mode"];
const editChart = ui["edit-chart"];
const editable = [ui["audio-file"], ui.demo, ui.lanes, ui.difficulty, ui.grip, chartMode, ui["chart-file"], editChart, ui.bpm, ui["first-beat"], ui.speed, ui.offset, ui.motion, ui.visibility];
const demoSong = { name: "Signal Run", detail: "내장 데모 · 132 BPM" };
const guidance = "판정선에 맞춰 누르세요. 롱노트는 한 박에 1콤보입니다.";
let song = demoSong;
let audio;
let gain;
let run;
let state = "ready";
let animation;
let pads = [];
const inputs = new Map();
const padPointers = new Map();
let down = [];

function setupAudio() {
  if (audio) return;
  audio = new AudioContext();
  gain = audio.createGain();
  gain.gain.value = Number(ui.volume.value) / 100;
  gain.connect(audio.destination);
}

function setState(next) {
  state = next;
  playfield.classList.toggle("playing", state === "running");
  const controlsLocked = !["ready", "results"].includes(state);
  for (const control of editable) control.disabled = controlsLocked;
  if (!controlsLocked && savedChart()) {
    ui.lanes.disabled = true;
    ui.difficulty.disabled = true;
  }
  ui.start.disabled = ["loading", "switching", "editing"].includes(state);
  ui.pause.disabled = !["running", "paused"].includes(state);
  ui.pause.textContent = state === "paused" ? "계속하기" : "일시정지";
  ui.overlay.hidden = state === "running";
  ui.quit.hidden = state !== "paused";
}

function show(title, detail, button, results = null) {
  ui["overlay-title"].textContent = title;
  ui["overlay-detail"].textContent = detail;
  ui.start.textContent = button;
  ui.results.hidden = !results;
  ui.results.replaceChildren();
  if (results) {
    results.forEach((count, i) => {
      const cell = document.createElement("div");
      const value = document.createElement("strong");
      value.textContent = count;
      cell.append(value, PulseChart.ranks[i]);
      ui.results.append(cell);
    });
  }
}

function laneCount() {
  return Number(ui.lanes.value);
}

function savedChart() {
  if (chartMode.value === "file") return song.chart;
  if (chartMode.value === "edited") return song.edited;
  return null;
}

function currentNotes(duration) {
  const lanes = laneCount();
  const difficulty = ui.difficulty.value;
  const thumbs = ui.grip.value === "thumbs";
  if (song === demoSong) return PulseChart.grid(0.5 + 48 * 60 / PulseChart.demoBpm, lanes, difficulty, PulseChart.demoBpm, 0.5, thumbs);
  const chart = savedChart();
  if (chart) return thumbs ? PulseChart.forThumbs(chart.notes, lanes, difficulty) : chart.notes;
  if (chartMode.value === "bpm") return PulseChart.grid(duration, lanes, difficulty, ui.bpm.valueAsNumber, ui["first-beat"].valueAsNumber, thumbs);
  if (song.autoChart?.lanes !== lanes || song.autoChart.difficulty !== difficulty || song.autoChart.thumbs !== thumbs) {
    const notes = PulseChart.fromPeaks(song.peaks, duration, lanes, difficulty, thumbs);
    song.autoChart = { lanes, difficulty, thumbs, notes };
  }
  return song.autoChart.notes;
}

function makePads() {
  inputs.clear();
  padPointers.clear();
  down = Array(laneCount()).fill(0);
  ui.pads.style.setProperty("--lanes", laneCount());
  pads = PulseChart.keys[laneCount()].map((key, lane) => {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.textContent = key === "Space" ? "␣" : key;
    button.setAttribute("aria-label", `${lane + 1}번 레인 · ${key}`);
    button.style.setProperty("--lane", colors[lane + (laneCount() === 5 ? 1 : 0)]);
    return button;
  });
  ui.pads.replaceChildren(...pads);
}

function padLaneAt(x, y, bounds) {
  if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) return -1;
  return Math.floor((x - bounds.left) * pads.length / bounds.width);
}

function enterPadLane(input, lane, stamp) {
  if (inputs.get(input) === lane) return;
  release(input, stamp);
  if (lane >= 0) press(input, lane, stamp);
}

function tracePadMovement(input, previous, sample, bounds) {
  let x = sample.clientX;
  const y = sample.clientY;
  // Ignore small sideways drift at a lane edge during vertical thumb motion.
  // Keep initial taps exact and retain the full path of deliberate swipes.
  const current = inputs.get(input);
  if (sample.pointerType === "touch" && current !== undefined) {
    const width = bounds.width / pads.length;
    const left = bounds.left + current * width;
    const right = left + width;
    const slack = Math.min(5, width * 0.08);
    if (x >= left - slack && x < right + slack) x = Math.max(left, Math.min(right - 0.01, x));
  }
  const dx = x - previous.x;
  const dy = y - previous.y;
  const lane = padLaneAt(x, y, bounds);

  // A browser can deliver one sample for a stroke across several pads.
  // Split its path at the pad edges and route each interval in travel order.
  if (dx || dy) {
    const edges = [1];
    if (dx) {
      for (let i = 0; i <= pads.length; i++) {
        const fraction = (bounds.left + bounds.width * i / pads.length - previous.x) / dx;
        if (fraction > 0 && fraction < 1) edges.push(fraction);
      }
    }
    if (dy) {
      for (const edge of [bounds.top, bounds.bottom]) {
        const fraction = (edge - previous.y) / dy;
        if (fraction > 0 && fraction < 1) edges.push(fraction);
      }
    }
    // A long gap may be stationary time on a hold, not time spent sliding.
    const elapsed = Math.min(50, Math.max(0, sample.timeStamp - previous.stamp));
    let start = 0;
    for (const end of edges.sort((a, b) => a - b)) {
      if (end <= start) continue;
      const middle = (start + end) / 2;
      const crossed = padLaneAt(previous.x + dx * middle, previous.y + dy * middle, bounds);
      enterPadLane(input, crossed, sample.timeStamp - (1 - start) * elapsed);
      start = end;
    }
  }
  enterPadLane(input, lane, sample.timeStamp);
  previous.x = x;
  previous.y = y;
  previous.stamp = sample.timeStamp;
}

// Keep native gestures available in menus, settings, the editor and the HUD.
function suppressPlayGesture(event) {
  if (state === "running" && event.cancelable) event.preventDefault();
}
for (const type of ["contextmenu", "selectstart", "dragstart"]) {
  playfield.addEventListener(type, suppressPlayGesture, true);
}
playfield.addEventListener("touchstart", suppressPlayGesture, { passive: false });

playfield.addEventListener("pointerdown", event => {
  if (event.button !== 0 || state !== "running" || (event.pointerType === "mouse" && event.ctrlKey)) return;
  const lane = padLaneAt(event.clientX, event.clientY, playfield.getBoundingClientRect());
  if (lane < 0) return;
  event.preventDefault();
  playfield.setPointerCapture(event.pointerId);
  padPointers.set(event.pointerId, { x: event.clientX, y: event.clientY, stamp: event.timeStamp });
  press(`p${event.pointerId}`, lane, event.timeStamp);
});

function trackPadPointer(event) {
  const previous = padPointers.get(event.pointerId);
  if (!previous) return;
  const bounds = playfield.getBoundingClientRect();
  const input = `p${event.pointerId}`;
  for (const sample of event.getCoalescedEvents?.() ?? []) tracePadMovement(input, previous, sample, bounds);
  tracePadMovement(input, previous, event, bounds);
}

playfield.addEventListener("pointermove", trackPadPointer);
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  playfield.addEventListener(type, event => {
    if (type === "lostpointercapture" && event.target !== playfield) return;
    if (type === "pointerup") trackPadPointer(event);
    padPointers.delete(event.pointerId);
    release(`p${event.pointerId}`, event.timeStamp, type !== "pointerup");
  });
}

function clearPausedInputs() {
  for (const id of padPointers.keys()) {
    if (playfield.hasPointerCapture(id)) playfield.releasePointerCapture(id);
  }
  padPointers.clear();
  inputs.clear();
  down.fill(0);
  for (const pad of pads) pad.classList.remove("active");
  // A pause is not a release judgement. Re-grip before the next beat to
  // continue the hold. Without a new press, no further beats are awarded.
  for (const hold of run.holds) if (hold) hold.pressed = false;
}

function configureSong(message) {
  ui["song-name"].textContent = song.name;
  ui["song-detail"].textContent = song.detail;
  ui["load-status"].textContent = message;
  chartMode.value = "auto";
  refreshSettings();
}

function refreshSettings() {
  const chart = savedChart();
  if (chart) ui.lanes.value = chart.laneCount;
  chartMode.querySelector('[value="file"]').disabled = !song.chart;
  chartMode.querySelector('[value="edited"]').disabled = !song.edited;
  editChart.hidden = song === demoSong;
  for (const node of document.querySelectorAll(".custom")) node.hidden = song === demoSong || (node.classList.contains("manual") && chartMode.value !== "bpm");
  run = null;
  let detail = guidance;
  if (chart || song === demoSong || chartMode.value === "auto") {
    const notes = currentNotes(song.buffer?.duration);
    const holds = notes.filter(note => note.end > note.time).length;
    const mode = chart && ui.grip.value === "thumbs" ? "양엄지용으로 재배치 · 원본 유지\n" : "";
    const doubles = notes.filter((n, i) => i && n.time === notes[i - 1].time && n.time !== notes[i - 2]?.time).length;
    const level = chart ? chart.name : ui.difficulty.selectedOptions[0].textContent;
    detail = `${mode}${level} · 최대 ${PulseChart.units(notes)}콤보\n탭 ${notes.length - holds}개 · 롱노트 ${holds}개 · 동시치기 ${doubles}회\n${guidance}`;
  }
  show(song.name, detail, "연주 시작");
  setState("ready");
  makePads();
  updateHud();
  draw();
}

ui["audio-file"].addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  setState("loading");
  show("음악 불러오는 중", "음의 시작과 높이, 이어지는 길이를 분석하고 있습니다.", "잠시만 기다려 주세요");
  try {
    setupAudio();
    const buffer = await audio.decodeAudioData(await file.arrayBuffer());
    const peaks = await PulseChart.analyze(buffer);
    const duration = `${Math.floor(buffer.duration / 60)}:${String(Math.floor(buffer.duration % 60)).padStart(2, "0")}`;
    song = { name: file.name.replace(/\.[^.]+$/, "") || file.name, detail: `내 음악 · ${duration}`, buffer, peaks };
    configureSong("노트 타이밍은 채보 검토·편집에서 곡을 들으며 확인할 수 있습니다.");
  } catch (error) {
    refreshSettings();
    ui["load-status"].textContent = "음악을 읽을 수 없습니다. 브라우저에서 재생되는 MP3 또는 WAV 파일을 확인하세요.";
  }
});

ui["chart-file"].addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || song === demoSong) return;
  setState("loading");
  try {
    song.chart = PulseChart.fromJson(JSON.parse(await file.text()), song.buffer.duration, song.peaks);
    chartMode.value = "file";
    refreshSettings();
    ui["load-status"].textContent = "채보를 불러왔습니다.";
  } catch (error) {
    refreshSettings();
    ui["load-status"].textContent = error instanceof SyntaxError ? "채보 파일의 JSON 문법을 확인하세요." : error.message;
  }
});

editChart.addEventListener("click", () => {
  if (song === demoSong || !["ready", "results"].includes(state)) return;
  const previousState = state;
  try {
    const lanes = laneCount();
    // Keep user-authored lanes intact in the editor. Thumb routing only
    // affects the playable copy of an imported or manually edited chart.
    const notes = savedChart()?.notes ?? currentNotes(song.buffer.duration);
    song.envelope ??= PulseChart.waveform(song.buffer);
    setState("editing");
    PulseEditor.open({
      context: audio, output: gain, buffer: song.buffer, peaks: song.peaks, envelope: song.envelope,
      notes, laneCount: lanes, name: song.name,
      beat: chartMode.value === "bpm" ? 60 / ui.bpm.valueAsNumber : undefined,
      onClose(edited) {
        if (!edited) {
          setState(previousState);
          editChart.focus();
          return;
        }
        song.edited = { laneCount: lanes, name: "수정 채보", notes: edited };
        chartMode.value = "edited";
        refreshSettings();
        ui["load-status"].textContent = "수정 채보를 적용했습니다.";
        ui.start.focus();
      }
    });
  } catch (error) {
    setState(previousState);
    ui["load-status"].textContent = error.message || "채보를 열 수 없습니다.";
  }
});

ui.demo.addEventListener("click", () => {
  song = demoSong;
  configureSong("음악은 이 기기에서만 처리됩니다.");
});
for (const field of [ui.lanes, ui.difficulty, ui.grip, chartMode]) field.addEventListener("change", refreshSettings);
function describeEffects() {
  const motion = { wave: "8박 주기로 0.7~1.3배 변속", boost: "판정선에 가까울수록 가속", brake: "판정선에 가까울수록 감속" };
  const view = { hidden: "아래쪽에서 사라짐", sudden: "중간부터 등장", both: "중간 구간만 표시" };
  const text = [motion[ui.motion.value], view[ui.visibility.value]].filter(Boolean).join(" · ");
  ui["effect-hint"].textContent = text;
  ui["effect-hint"].hidden = !text;
}
for (const field of [ui.motion, ui.visibility]) field.addEventListener("change", describeEffects);
describeEffects();
ui.volume.addEventListener("input", () => {
  if (gain) gain.gain.value = Number(ui.volume.value) / 100;
});

async function start() {
  if (state === "paused") return togglePause();
  if (!["ready", "results"].includes(state)) return;
  setState("loading");
  try {
    setupAudio();
    await audio.resume();
    const buffer = song === demoSong ? (demoSong.buffer ??= PulseChart.demo(audio)) : song.buffer;
    const lanes = laneCount();
    const notes = currentNotes(buffer.duration);
    if (!notes.length) throw new Error("연주할 노트를 찾지 못했습니다. 채보를 편집하거나 BPM과 첫 박자를 입력하세요.");
    if (!ui.speed.checkValidity() || !ui.offset.checkValidity() || !ui.speed.value || !ui.offset.value) {
      throw new Error("노트 속도는 1~10, 판정 보정은 -200~200ms 범위로 입력하세요.");
    }
    const beat = song === demoSong ? 60 / PulseChart.demoBpm :
      chartMode.value === "bpm" ? 60 / ui.bpm.valueAsNumber : PulseChart.beatAt(song.peaks, notes[0].time + 5);
    const scroll = createScroll(6 / Number(ui.speed.value), ui.motion.value, ui.visibility.value, beat, notes[0].time);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    const queues = Array.from({ length: lanes }, () => []);
    for (const note of notes) queues[note.lane].push(note);
    makePads();
    run = {
      source, queues, offset: Number(ui.offset.value) / 1000, scroll,
      zero: audio.currentTime + 3, duration: buffer.duration, pausedTime: 0,
      cursors: Array(lanes).fill(0), holds: Array(lanes).fill(null),
      total: PulseChart.units(notes),
      counts: PulseChart.ranks.map(() => 0), earned: 0, judged: 0, combo: 0, best: 0, feedback: "", feedbackUntil: -Infinity
    };
    source.start(run.zero);
    setState("running");
    playfield.closest(".play").scrollIntoView({ block: "nearest", inline: "nearest" });
    updateHud();
    animation = requestAnimationFrame(frame);
  } catch (error) {
    run = null;
    setState("ready");
    updateHud();
    draw();
    show(song.name, error.message || "오디오를 시작할 수 없습니다.", "다시 시도");
  }
}

function rawTime(stamp = performance.now()) {
  if (["paused", "switching"].includes(state)) return run.pausedTime;
  const output = audio.getOutputTimestamp?.();
  if (output?.performanceTime > 0) {
    return Math.min(audio.currentTime, output.contextTime + (stamp - output.performanceTime) / 1000) - run.zero;
  }
  return audio.currentTime + (stamp - performance.now()) / 1000 - run.zero;
}

function feedback(rank, time, error) {
  run.counts[rank]++;
  run.judged++;
  run.earned += PulseChart.weights[rank];
  run.combo = rank === PulseChart.miss ? 0 : run.combo + 1;
  run.best = Math.max(run.best, run.combo);
  const offset = error === undefined ? "" : ` · ${error > 0 ? "+" : ""}${Math.round(error * 1000)} ms`;
  run.feedback = `${PulseChart.ranks[rank]}${offset}${run.combo > 1 ? `\n${run.combo} COMBO` : ""}`;
  run.feedbackUntil = time + 0.66;
}

function advanceHold(lane, time) {
  const hold = run.holds[lane];
  if (!hold) return;
  const ends = hold.note.beatEnds;
  // Process all beats crossed in this frame, including after a slow frame.
  while (hold.next < ends.length && time >= ends[hold.next]) {
    feedback(hold.pressed ? hold.rank : PulseChart.miss, time);
    hold.next++;
    hold.rank = hold.pressed ? 0 : PulseChart.miss;
  }
  if (hold.next === ends.length) run.holds[lane] = null;
}

function advanceLane(lane, time) {
  advanceHold(lane, time);
  const queue = run.queues[lane];
  while (run.cursors[lane] < queue.length && time - queue[run.cursors[lane]].time > PulseChart.windowSeconds + 1e-9) {
    const note = queue[run.cursors[lane]++];
    if (note.beatEnds) {
      run.holds[lane] = { note, next: 0, rank: PulseChart.miss, pressed: false };
      advanceHold(lane, time);
    } else feedback(PulseChart.miss, time);
  }
}

function press(input, lane, stamp) {
  if (state !== "running" || inputs.has(input)) return;
  inputs.set(input, lane);
  if (++down[lane] > 1) return;
  pads[lane].classList.add("active");
  const time = rawTime(stamp) - run.offset;
  advanceLane(lane, time);
  const hold = run.holds[lane];
  if (hold) {
    // A broken beat remains a miss. The next full beat can be earned again.
    hold.pressed = true;
    return;
  }
  const note = run.queues[lane][run.cursors[lane]];
  if (!note) return;
  const error = time - note.time;
  const rank = PulseChart.judge(error);
  if (rank === PulseChart.miss) return;
  run.cursors[lane]++;
  if (!note.beatEnds) return feedback(rank, time, error);
  run.holds[lane] = { note, next: 0, rank, pressed: true };
  run.feedback = "HOLD";
  run.feedbackUntil = time + 0.35;
  advanceHold(lane, time);
}

function release(input, stamp, canceled = false) {
  if (!inputs.has(input)) return;
  const lane = inputs.get(input);
  inputs.delete(input);
  if (--down[lane]) return;
  pads[lane].classList.remove("active");
  const time = rawTime(stamp) - run.offset;
  advanceHold(lane, time);
  const hold = run.holds[lane];
  if (!hold) return;
  const remaining = hold.note.end - time;
  if (!canceled && remaining <= PulseChart.windowSeconds + 1e-9 && hold.next === hold.note.beatEnds.length - 1) {
    // Releasing within the tail window completes the last beat only once.
    feedback(Math.max(hold.rank, PulseChart.judge(remaining)), time);
    run.holds[lane] = null;
  } else {
    hold.pressed = false;
    hold.rank = PulseChart.miss;
  }
}

async function togglePause() {
  if (state === "running") {
    run.pausedTime = rawTime();
    cancelAnimationFrame(animation);
    setState("switching");
    clearPausedInputs();
    show("일시정지", run.holds.some(Boolean) ? "계속한 뒤 롱노트를 다시 눌러 주세요." : "준비되면 연주를 계속하세요.", "계속하기");
    try {
      await audio.suspend();
      setState("paused");
    } catch {
      setState("running");
      animation = requestAnimationFrame(frame);
    }
  } else if (state === "paused") {
    setState("switching");
    try {
      await audio.resume();
      setState("running");
      animation = requestAnimationFrame(frame);
    } catch {
      setState("paused");
      show("일시정지", "오디오를 다시 시작할 수 없습니다.", "다시 시도");
    }
  }
}

function finish() {
  makePads();
  run.source.disconnect();
  updateHud(1);
  setState("results");
  const score = scoreFor(run.total);
  show(`연주 완료 · ${PulseChart.grade(score)}`, `${song.name}\n종합 점수 ${score.toLocaleString("ko-KR")}점 · ${ui.accuracy.textContent}`, "다시 연주", run.counts);
  draw();
}

function frame() {
  if (state !== "running") return;
  const raw = rawTime();
  const time = raw - run.offset;
  run.queues.forEach((_, lane) => advanceLane(lane, time));
  if (raw >= run.duration && run.judged === run.total) return finish();
  updateHud(raw / run.duration);
  draw(time);
  animation = requestAnimationFrame(frame);
}

function scoreFor(units) {
  return units ? Math.floor(1000 * run.earned / units) : 0;
}

function updateHud(progress = 0) {
  ui.progress.value = Math.max(0, Math.min(1, progress));
  ui.score.textContent = String(scoreFor(run?.total)).padStart(7, "0");
  ui.best.textContent = run?.best ?? 0;
  ui.accuracy.textContent = run?.judged ? `${PulseChart.percentage(scoreFor(run.judged))}%` : "—";
}

// Integrate velocity over the time between now and each note. This keeps
// every head, beat mark and tail on the judgement line at its original time.
function createScroll(approach, motion, visibility, beat, origin) {
  const omega = 2 * Math.PI / (8 * beat);
  const distance = t => t - 0.30 * Math.sin(omega * (t - origin)) / omega;
  const clamp = value => Math.min(1, Math.max(0, value));
  return {
    position(now, hit) {
      const remaining = motion === "wave" ? distance(hit) - distance(now) : hit - now;
      const r = remaining / approach;
      if (r <= 0 || r >= 1) return 1 - r;
      if (motion === "boost") return 1 - r - 0.65 * r * (1 - r);
      if (motion === "brake") return 1 - r + 0.65 * r * (1 - r);
      return 1 - r;
    },
    opacity(position) {
      const fadeIn = visibility === "sudden" || visibility === "both" ? clamp((position - 0.30) / 0.16) : 1;
      const fadeOut = visibility === "hidden" || visibility === "both" ? clamp((0.88 - position) / 0.22) : 1;
      return fadeIn * fadeOut;
    }
  };
}

function draw(time = NaN) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const pixelsWide = Math.round(width * density);
  const pixelsHigh = Math.round(height * density);
  if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
    canvas.width = pixelsWide;
    canvas.height = pixelsHigh;
  }
  if (!width || !height) return;
  graphics.setTransform(density, 0, 0, density, 0, 0);
  const count = laneCount();
  const spacing = width / count;
  const line = height - 25;
  const active = Number.isFinite(time);
  const y = noteTime => run.scroll.position(time, noteTime) * line;
  for (let lane = 0; lane < count; lane++) {
    const x = lane * spacing;
    const color = colors[lane + (count === 5 ? 1 : 0)];
    graphics.fillStyle = down[lane] ? "#263a4c" : lane === Math.floor(count / 2) ? "#182b36" : lane % 2 ? "#162234" : "#121e2e";
    graphics.fillRect(x, 0, spacing, height);
    graphics.fillStyle = "#314156";
    graphics.fillRect(x, 0, 1, height);
    graphics.fillStyle = color;
    graphics.fillRect(x + 1, line, spacing - 2, 2);
    if (!active) continue;
    const queue = run.queues[lane];
    const hold = run.holds[lane];
    if (hold) drawNote(x, spacing, line, y(hold.note.end), hold.pressed ? color : "#ca8290", hold.note, y, hold.next);
    for (let index = run.cursors[lane]; index < queue.length; index++) {
      const note = queue[index];
      const head = y(note.time);
      if (head < -6) break;
      const alpha = run.scroll.opacity(head / line);
      if (alpha > 0) drawNote(x, spacing, head, y(note.end), color, note, y, 0, alpha);
    }
  }
  if (active && time < -0.04) ui.feedback.textContent = String(Math.max(1, Math.ceil(-time)));
  else ui.feedback.textContent = active && time < run.feedbackUntil ? run.feedback : "";
}

function drawNote(x, width, head, end, color, note, y, next = 0, alpha = 1) {
  const padding = Math.min(8, width * 0.12);
  graphics.globalAlpha = alpha;
  graphics.fillStyle = color;
  if (note.beatEnds) {
    graphics.globalAlpha = alpha * 0.52;
    graphics.fillRect(x + width * 0.28, end, width * 0.44, Math.max(0, head - end));
    graphics.globalAlpha = alpha;
    graphics.fillRect(x + width * 0.22, end - 3, width * 0.56, 6);
    for (let i = next; i < note.beatEnds.length - 1; i++) {
      const mark = y(note.beatEnds[i]);
      if (mark < 0) break;
      graphics.fillRect(x + width * 0.28, mark - 1.5, width * 0.44, 3);
    }
  }
  graphics.fillRect(x + padding, head - 5, width - 2 * padding, 10);
  graphics.fillStyle = "#ffffff85";
  graphics.fillRect(x + padding, head - 5, width - 2 * padding, 2);
  graphics.globalAlpha = 1;
}

document.addEventListener("keydown", event => {
  if (state === "running" && (event.ctrlKey || event.metaKey) && event.code === "KeyA" &&
      (event.target === document.body || playfield.contains(event.target))) {
    event.preventDefault();
    return;
  }
  if (event.code === "Escape" && ["running", "paused"].includes(state)) {
    event.preventDefault();
    if (!event.repeat) togglePause();
    return;
  }
  if (state !== "running" || event.ctrlKey || event.altKey || event.metaKey) return;
  const lane = PulseChart.keys[laneCount()].findIndex(key => event.code === (key === "Space" ? key : `Key${key}`));
  if (lane < 0) return;
  event.preventDefault();
  if (!event.repeat) press(event.code, lane, event.timeStamp);
});
document.addEventListener("keyup", event => {
  if (inputs.has(event.code)) {
    event.preventDefault();
    release(event.code, event.timeStamp);
  }
});
function interrupt() {
  if (state !== "running") return;
  togglePause();
}
window.addEventListener("blur", interrupt);
window.addEventListener("pagehide", interrupt);
window.screen.orientation?.addEventListener("change", () => {
  if (padPointers.size) interrupt();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) interrupt(); });
ui.start.addEventListener("click", start);
ui.pause.addEventListener("click", togglePause);
ui.quit.addEventListener("click", () => {
  if (state !== "paused") return;
  run.source.stop();
  run.source.disconnect();
  refreshSettings();
});
new ResizeObserver(() => {
  if (state === "paused") draw(run.pausedTime - run.offset);
  else if (state !== "running") draw();
}).observe(ui.stage);
configureSong("음악은 이 기기에서만 처리됩니다.");

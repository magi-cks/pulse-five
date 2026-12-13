"use strict";

const PulseEditor = (() => {
  const dialog = document.getElementById("chart-editor");
  const controls = Object.fromEntries(Array.from(dialog.querySelectorAll("[id^='editor-']"),
    element => [element.id.slice(7), element]));
  const canvas = controls.waveform;
  const graphics = canvas.getContext("2d");
  const onsetRadius = 0.18;
  let draft;

  function open({ context, output, buffer, peaks, envelope, notes, laneCount, name, beat, onClose }) {
    const keys = PulseChart.keys[laneCount];
    draft = { context, output, buffer, peaks, envelope, keys, name, beat, onClose,
      notes: [...notes], byLane: [], position: 0, viewStart: 0, selected: null,
      history: [], request: 0, pending: false, preview: null, animation: 0 };
    updateLanes();
    controls.song.textContent = name;
    controls.seek.max = buffer.duration;
    controls.lane.replaceChildren(...keys.map((key, lane) => new Option(`${lane + 1} · ${key}`, lane)));
    fillFields();
    dialog.showModal();
    updateControls();
    status(notes.length ? `${notes.length}개 노트를 검토할 수 있습니다.` : "현재 위치를 선택하고 노트를 추가하세요.");
  }

  function status(message) {
    controls.status.textContent = message;
  }

  function updateLanes() {
    draft.notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    draft.byLane = draft.keys.map(() => []);
    for (const note of draft.notes) draft.byLane[note.lane].push(note);
  }

  function milliseconds(time) {
    return Math.min(Math.round(time * 1000), Math.floor(draft.buffer.duration * 1000));
  }

  function fillFields() {
    const note = draft.selected;
    if (note) controls.lane.value = note.lane;
    controls.start.value = milliseconds(note?.time ?? draft.position);
    controls.end.value = note && note.end > note.time ? milliseconds(note.end) : "";
  }

  function timeLabel(seconds) {
    const time = Math.floor(seconds * 1000);
    const minutes = Math.floor(time / 60000);
    const withinMinute = ((time % 60000) / 1000).toFixed(3).padStart(6, "0");
    return `${minutes}:${withinMinute}`;
  }

  function renderPosition() {
    controls.seek.value = draft.position;
    controls.time.textContent = `${timeLabel(draft.position)} / ${timeLabel(draft.buffer.duration)}`;
    draw();
  }

  function updateControls() {
    const selected = draft.selected;
    const peak = selected && PulseChart.nearestOnset(draft.peaks, selected.time, onsetRadius);
    const delta = peak ? Math.round((peak.time - selected.time) * 1000) : 0;
    if (!selected) controls.onset.textContent = "노트를 선택하면 가까운 소리 시작점을 확인할 수 있습니다.";
    else if (!peak) controls.onset.textContent = "180 ms 안에 감지된 소리 시작점이 없습니다. 구간을 듣고 확인하세요.";
    else controls.onset.textContent = delta === 0 ? "가까운 소리 시작점과 같은 위치입니다." :
      `가까운 소리 시작점이 ${Math.abs(delta)} ms ${delta < 0 ? "앞" : "뒤"}에 있습니다. ${Math.abs(delta) >= 35 ? "구간을 듣고 확인하세요." : ""}`;
    for (const key of ["move", "delete", "clear-selection"]) controls[key].disabled = !selected;
    controls.snap.disabled = !peak || Math.abs(delta) < 1;
    controls.undo.disabled = !draft.history.length;
    controls.apply.disabled = !draft.notes.length;
    controls.export.disabled = !draft.notes.length;
    controls["prev-note"].disabled = !draft.notes.length;
    controls["next-note"].disabled = !draft.notes.length;
    controls.play.textContent = draft.preview || draft.pending ? "일시정지" : "음악 재생";
    renderPosition();
  }

  function clampTime(time) {
    return Math.max(0, Math.min(draft.buffer.duration, time));
  }

  function seek(time) {
    stopPreview();
    draft.position = clampTime(time);
    if (!draft.selected) fillFields();
    updateControls();
  }

  function choose(note) {
    stopPreview();
    draft.selected = note;
    if (note) draft.position = note.time;
    fillFields();
    updateControls();
  }

  function selectAdjacent(direction) {
    if (!draft.notes.length) return;
    const activeIndex = draft.selected ? draft.notes.indexOf(draft.selected) : -1;
    const index = activeIndex >= 0 ? activeIndex + direction :
      PulseChart.lowerBound(draft.notes, draft.position + (direction < 0 ? 1e-9 : 0)) + (direction < 0 ? -1 : 0);
    choose(draft.notes[Math.max(0, Math.min(draft.notes.length - 1, index))]);
  }

  function makeClick(context) {
    const rate = context.sampleRate;
    const sound = context.createBuffer(1, Math.ceil(rate * 0.027), rate);
    const data = sound.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const time = i / rate;
      data[i] = Math.sin(time * 2 * Math.PI * 1150) * Math.min(1, time * 1800) * Math.exp(-time * 160) * 0.48;
    }
    return sound;
  }

  async function play(from, to) {
    stopPreview();
    const active = draft;
    if (to <= from) return;
    const request = ++active.request;
    active.pending = true;
    active.position = from;
    updateControls();
    try {
      await active.context.resume();
      if (draft !== active || request !== active.request) return;
      const source = active.context.createBufferSource();
      source.buffer = active.buffer;
      const clickBus = active.context.createGain();
      clickBus.gain.value = Number(controls.clicks.checked);
      source.connect(active.output);
      clickBus.connect(active.output);
      active.click ??= makeClick(active.context);
      const start = active.context.currentTime + 0.06;
      source.start(start, from, to - from);
      active.pending = false;
      active.preview = { source, clickBus, from, to, start, next: PulseChart.lowerBound(active.notes, from), lastClick: -Infinity };
      tick();
    } catch {
      if (draft !== active || request !== active.request) return;
      stopPreview();
      updateControls();
      status("음악을 재생할 수 없습니다. 재생을 다시 눌러 주세요.");
    }
  }

  function audibleTime(context) {
    const timestamp = context.getOutputTimestamp?.();
    if (timestamp?.performanceTime > 0) {
      return Math.min(context.currentTime, timestamp.contextTime + (performance.now() - timestamp.performanceTime) / 1000);
    }
    return context.currentTime;
  }

  function tick() {
    const preview = draft.preview;
    const clock = draft.context;
    const now = clock.currentTime;
    const limit = Math.min(preview.to, preview.from + now - preview.start + 0.16);
    while (preview.next < draft.notes.length && draft.notes[preview.next].time < limit) {
      const time = draft.notes[preview.next++].time;
      const when = preview.start + time - preview.from;
      if (when < now || time - preview.lastClick < 0.003) continue;
      const click = clock.createBufferSource();
      click.buffer = draft.click;
      click.connect(preview.clickBus);
      click.onended = () => click.disconnect();
      click.start(when);
      preview.lastClick = time;
    }
    draft.position = Math.min(preview.to, preview.from + Math.max(0, audibleTime(clock) - preview.start));
    if (draft.position >= preview.to) {
      stopPreview();
      updateControls();
      return;
    }
    renderPosition();
    draft.animation = requestAnimationFrame(tick);
  }

  function stopPreview() {
    draft.request++;
    draft.pending = false;
    cancelAnimationFrame(draft.animation);
    const preview = draft.preview;
    if (!preview) return;
    draft.preview = null;
    preview.source.stop();
    preview.source.disconnect();
    preview.clickBus.disconnect();
  }

  function fieldsNote() {
    if (!controls.start.validity.valid || !controls.end.validity.valid) {
      throw new Error("시작과 끝을 곡 길이 안의 밀리초 값으로 입력하세요.");
    }
    const lane = Number(controls.lane.value);
    const time = controls.start.valueAsNumber / 1000;
    const end = controls.end.value === "" ? time : controls.end.valueAsNumber / 1000;
    if (controls.end.value !== "" && end <= time) throw new Error("롱노트 끝은 시작보다 뒤에 있어야 합니다.");
    return { lane, time, end };
  }

  function replaceNote(previous, note, message) {
    stopPreview();
    if (note) {
      if (!Number.isInteger(note.lane) || !draft.byLane[note.lane] || !Number.isFinite(note.time) || !Number.isFinite(note.end) ||
          note.time < 0 || note.time >= draft.buffer.duration || note.end < note.time || note.end > draft.buffer.duration) {
        throw new Error("시작과 끝을 곡 길이 안의 밀리초 값으로 입력하세요.");
      }
      if (draft.byLane[note.lane].some(other => other !== previous && note.time <= other.end + 1e-9 && note.end >= other.time - 1e-9)) {
        throw new Error("같은 레인에서 노트가 겹칩니다. 시간이나 레인을 바꿔 주세요.");
      }
      if (!previous && draft.notes.length >= 100000) throw new Error("채보에는 최대 100,000개의 노트를 넣을 수 있습니다.");
      if (previous && note.lane === previous.lane && note.time === previous.time && note.end === previous.end) {
        updateControls();
        status("노트 위치가 그대로입니다.");
        return;
      }
    }
    if (note && note.end > note.time) {
      if (previous?.beatEnds && Math.abs((previous.end - previous.time) - (note.end - note.time)) < 0.0011) {
        note.beatEnds = previous.beatEnds.map((t, i) =>
          i === previous.beatEnds.length - 1 ? note.end : note.time + (t - previous.time));
      } else {
        note = PulseChart.withBeats(note, draft.beat ?? PulseChart.beatAt(draft.peaks, note.time));
      }
    }
    draft.history.push({ notes: draft.notes, selected: draft.selected });
    if (draft.history.length > 30) draft.history.shift();
    draft.notes = draft.notes.filter(other => other !== previous);
    if (note) draft.notes.push(note);
    updateLanes();
    choose(note);
    status(message);
  }

  function tryEdit(action) {
    try { action(); }
    catch (error) {
      updateControls();
      status(error.message);
    }
  }

  function undo() {
    if (!draft.history.length) return;
    const previous = draft.history.pop();
    draft.notes = previous.notes;
    updateLanes();
    choose(previous.selected);
    status("마지막 변경을 되돌렸습니다.");
  }

  function close(notes = null) {
    if (!draft) return;
    const complete = draft.onClose;
    stopPreview();
    draft = null;
    dialog.close();
    complete(notes);
  }

  function dismiss() {
    if (!draft.history.length || window.confirm("적용하지 않은 편집 내용을 버리고 닫을까요?")) close();
  }

  function exportChart() {
    const chart = PulseChart.toJson(draft.notes, draft.keys.length, draft.name, draft.buffer.duration);
    const url = URL.createObjectURL(new Blob([JSON.stringify(chart, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${draft.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 96)}.chart.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status("채보 JSON을 다운로드했습니다.");
  }

  function plot() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const span = Math.min(draft.buffer.duration, width < 560 ? 4 : 7);
    const lastStart = Math.max(0, draft.buffer.duration - span);
    if (draft.preview || draft.position < draft.viewStart || draft.position > draft.viewStart + span) {
      draft.viewStart = draft.position - span * 0.23;
    }
    draft.viewStart = Math.max(0, Math.min(lastStart, draft.viewStart));
    return { width, height, left: 42, right: width - 10, waveTop: 20, lanesTop: 78,
      from: draft.viewStart, to: draft.viewStart + span, span, laneHeight: (height - 84) / draft.keys.length };
  }

  function draw() {
    const view = plot();
    if (view.width <= view.left + 10 || view.laneHeight <= 0 || view.span <= 0) return;
    const density = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(view.width * density);
    const height = Math.round(view.height * density);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const xAt = time => view.left + (time - view.from) * (view.right - view.left) / view.span;
    const mid = (view.waveTop + view.lanesTop) / 2;
    graphics.setTransform(density, 0, 0, density, 0, 0);
    graphics.fillStyle = "#101a29";
    graphics.fillRect(0, 0, view.width, view.height);
    graphics.font = "11px system-ui, sans-serif";
    draft.keys.forEach((key, lane) => {
      const y = view.lanesTop + lane * view.laneHeight;
      graphics.fillStyle = lane % 2 === 0 ? "#18283a" : "#142132";
      graphics.fillRect(0, y, view.right, view.laneHeight - 1);
      graphics.fillStyle = "#d4e6fa";
      graphics.fillText(key, 8, y + view.laneHeight / 2 + 4);
    });
    for (let time = Math.ceil(view.from * 2) / 2; time <= view.to; time += 0.5) {
      const x = xAt(time);
      graphics.fillStyle = "#33465d";
      graphics.fillRect(x, view.waveTop, 1, view.height - view.waveTop - 6);
      if (x < view.right - 23) {
        graphics.fillStyle = "#b9cae0";
        graphics.fillText(`${time.toFixed(1)}s`, x + 2, 14);
      }
    }

    const { bins, secondsPerBin } = draft.envelope;
    const firstBin = Math.max(0, Math.floor(view.from / secondsPerBin));
    const lastBin = Math.min(bins.length, Math.ceil(view.to / secondsPerBin));
    graphics.save();
    graphics.beginPath();
    graphics.rect(view.left, view.waveTop, view.right - view.left, view.height - view.waveTop - 6);
    graphics.clip();
    graphics.fillStyle = "#619fc2";
    graphics.fillRect(view.left, mid, view.right - view.left, 1);
    for (let index = firstBin; index < lastBin; index++) {
      const amp = Math.max(0.5, bins[index] * 26);
      graphics.fillRect(xAt(index * secondsPerBin), mid - amp, Math.max(1, secondsPerBin * (view.right - view.left) / view.span), amp * 2);
    }
    graphics.fillStyle = "#e69b52";
    for (let index = PulseChart.lowerBound(draft.peaks, view.from); index < draft.peaks.length && draft.peaks[index].time <= view.to; index++) {
      graphics.fillRect(xAt(draft.peaks[index].time), view.waveTop, 1, 16);
    }
    draft.byLane.forEach((notes, lane) => {
      const middle = view.lanesTop + (lane + 0.5) * view.laneHeight;
      let first = PulseChart.lowerBound(notes, view.from);
      if (first > 0 && notes[first - 1].end >= view.from) first--;
      for (let index = first; index < notes.length && notes[index].time <= view.to; index++) {
        const note = notes[index];
        const x = xAt(note.time);
        graphics.fillStyle = note === draft.selected ? "#ffd68e" : "#a4f4db";
        if (note.end > note.time) graphics.fillRect(x, middle - 2, xAt(note.end) - x, 4);
        const half = note === draft.selected ? 5 : 3;
        graphics.fillRect(x - half, middle - 7, half * 2, 14);
      }
    });
    graphics.fillStyle = "#fff";
    graphics.fillRect(Math.min(view.right - 1, xAt(draft.position)), view.waveTop, 1, view.height - view.waveTop - 6);
    graphics.restore();
  }

  canvas.addEventListener("click", event => {
    const view = plot();
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left - canvas.clientLeft;
    const y = event.clientY - rect.top - canvas.clientTop;
    if (x < view.left || x > view.right) return;
    const time = view.from + (x - view.left) * view.span / (view.right - view.left);
    const lane = Math.floor((y - view.lanesTop) / view.laneHeight);
    const notes = draft.byLane[lane];
    const distance = 12 * view.span / (view.right - view.left);
    if (notes?.length) {
      const index = PulseChart.lowerBound(notes, time);
      const earlier = notes[index - 1];
      if (earlier && earlier.end > earlier.time && time <= earlier.end) return choose(earlier);
      const candidate = [earlier, notes[index]].filter(Boolean).sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time))[0];
      if (candidate && Math.abs(candidate.time - time) <= distance) return choose(candidate);
    }
    draft.selected = null;
    seek(time);
  });

  controls.play.addEventListener("click", () => {
    if (draft.pending || draft.preview) { stopPreview(); updateControls(); }
    else play(draft.position >= draft.buffer.duration ? 0 : draft.position, draft.buffer.duration);
  });
  controls.preview.addEventListener("click", () => {
    const time = draft.selected?.time ?? draft.position;
    play(Math.max(0, time - 1.2), Math.min(draft.buffer.duration, time + 1.2));
  });
  controls.clicks.addEventListener("change", () => {
    if (draft.preview) draft.preview.clickBus.gain.value = Number(controls.clicks.checked);
  });
  controls.back.addEventListener("click", () => seek(draft.position - 5));
  controls.forward.addEventListener("click", () => seek(draft.position + 5));
  controls.seek.addEventListener("input", () => seek(controls.seek.valueAsNumber));
  controls["prev-note"].addEventListener("click", () => selectAdjacent(-1));
  controls["next-note"].addEventListener("click", () => selectAdjacent(1));
  controls["clear-selection"].addEventListener("click", () => choose(null));
  controls["use-time"].addEventListener("click", () => {
    stopPreview();
    const length = controls.end.valueAsNumber - controls.start.valueAsNumber;
    controls.start.value = milliseconds(draft.position);
    if (length > 0) controls.end.value = controls.start.valueAsNumber + length;
    updateControls();
  });
  controls.add.addEventListener("click", () => tryEdit(() => replaceNote(null, fieldsNote(), "노트를 추가했습니다.")));
  controls.move.addEventListener("click", () => tryEdit(() => replaceNote(draft.selected, fieldsNote(), "노트를 수정했습니다.")));
  controls.delete.addEventListener("click", () => replaceNote(draft.selected, null, "노트를 삭제했습니다."));
  controls.snap.addEventListener("click", () => tryEdit(() => {
    const note = draft.selected;
    const peak = PulseChart.nearestOnset(draft.peaks, note.time, onsetRadius);
    if (peak) replaceNote(note, { lane: note.lane, time: peak.time, end: peak.time + (note.end - note.time) }, "감지된 소리 시작점으로 옮겼습니다.");
  }));
  controls.undo.addEventListener("click", undo);
  controls.export.addEventListener("click", () => tryEdit(exportChart));
  controls.apply.addEventListener("click", () => close(draft.notes));
  controls.close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && draft) { stopPreview(); updateControls(); }
  });
  new ResizeObserver(() => { if (draft) draw(); }).observe(canvas);

  return { open };
})();

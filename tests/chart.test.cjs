const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../chart.js"), "utf8");
const chart = vm.runInNewContext(source + "\nPulseChart", { performance, setTimeout });
const difficulties = ["easy", "normal", "hard", "expert", "master"];

test("Perfect, Great and Good have symmetric inclusive timing windows", () => {
  for (const [ms, label, points] of [[0, "Perfect", 1000], [45, "Perfect", 1000],
    [46, "Great", 700], [80, "Great", 700], [81, "Good", 300], [140, "Good", 300], [141, "Miss", 0]]) {
    for (const sign of [-1, 1]) {
      const index = chart.judge(sign * ms / 1000);
      assert.equal(chart.ranks[index], label);
      assert.equal(chart.weights[index], points);
    }
  }
});

test("50% is F, and each grade owns its upper boundary", () => {
  assert.equal(chart.grade(0), "F");
  assert.equal(chart.grade(500000), "F");
  assert.equal(chart.grade(504999), "F");
  assert.equal(chart.percentage(505000), 51);
  for (const [i, letter] of Array.from("DCBAS").entries()) {
    const base = 500000 + i * 100000;
    for (const [extra, suffix] of [[5000, "-"], [34999, "-"], [35000, ""], [40000, ""], [74999, ""], [75000, "+"], [100000, "+"]]) {
      assert.equal(chart.grade(base + extra), letter + suffix);
    }
  }
});

function recording(duration, rate = 24000) {
  const samples = new Float32Array(Math.round(rate * duration));
  return {
    sampleRate: rate, duration, length: samples.length, numberOfChannels: 1,
    getChannelData: () => samples,
    tone(at, length, hz, volume, vibrato = 0) {
      const start = Math.round(at * rate);
      for (let i = 0; i < length * rate; i++) {
        const t = i / rate;
        const envelope = Math.min(1, t / 0.02, (length - t) / 0.03);
        samples[start + i] += volume * envelope * Math.sin(2 * Math.PI * hz * t + vibrato * Math.sin(32 * t));
      }
    }
  };
}

test("a sustained melody survives vibrato and separate accompaniment onsets", async () => {
  const song = recording(3.5);
  song.tone(0.5, 1.8, 330, 0.3, 0.8);
  for (const [i, hz] of [523, 587, 659].entries()) song.tone(1 + 0.4 * i, 0.15, hz, 0.2);
  const peaks = await chart.analyze(song);
  const notes = chart.fromPeaks(peaks, song.duration, 5, "normal");
  assert.equal(notes.length, 4);
  assert.ok(Math.abs(notes[0].time - 0.5) < 0.04);
  assert.ok(Math.abs(notes[0].end - 2.3) < 0.08);
  for (const [i, note] of notes.slice(1).entries()) {
    assert.equal(note.time, note.end);
    assert.ok(Math.abs(note.time - (1 + 0.4 * i)) < 0.04);
    assert.notEqual(note.lane, notes[0].lane);
  }
});

test("silence and the cut at the end of a recording do not add notes", async () => {
  const song = recording(2, 44100);
  assert.equal((await chart.analyze(song)).length, 0);
  const mono = song.getChannelData();
  for (let i = 0; i < mono.length; i++) mono[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / song.sampleRate);
  const inverse = mono.map(sample => -sample);
  song.numberOfChannels = 2;
  song.getChannelData = i => i ? inverse : mono;
  const peaks = await chart.analyze(song);
  assert.equal(peaks.length, 1);
  assert.ok(peaks[0].sustainEnd > 1.9);
});

test("a repeated ascending phrase uses the same rising lanes without quantizing the attacks", () => {
  const peaks = [60, 62, 65, 67, 60, 62, 65, 67].map((pitch, i) => ({
    time: 0.3 + i * 0.42 + (i % 2) * 0.016, pitch, strength: 3
  }));
  const notes = chart.fromPeaks(peaks, 4, 5, "normal");
  assert.equal(notes.length, peaks.length);
  for (const [i, note] of notes.entries()) {
    assert.equal(note.time, peaks[i].time);
    if (i % 4) assert.ok(note.lane > notes[i - 1].lane);
    if (i >= 4) assert.equal(note.lane, notes[i - 4].lane);
  }
});

test("dense charts respect finger limits and survive JSON export", () => {
  const peaks = Array.from({ length: 100 }, (_, i) => ({
    time: i * 0.15, strength: i % 4 ? 2 : 9, pitch: 55 + (i * 7) % 18,
    bass: 0.2, treble: 0.2, sustainEnd: i % 3 ? null : i * 0.15 + 0.85
  }));
  for (const lanes of [5, 7]) {
    let count = 0;
    for (const level of difficulties) {
      const notes = chart.fromPeaks(peaks, 16, lanes, level);
      assert.ok(notes.length > count);
      count = notes.length;
      assert.ok(notes.some(n => n.end > n.time));
      checkThumbs(notes, lanes);
      for (const note of notes) {
        const simultaneous = notes.filter(n => n.time === note.time || (n.time < note.time && n.end > note.time));
        assert.ok(simultaneous.length <= 2);
      }
      const json = chart.toJson(notes, lanes, level, 16);
      assert.equal(chart.fromJson(json, 16).notes.length, count);
    }
  }
});

function checkThumbs(notes, lanes) {
  const center = (lanes - 1) / 2;
  const free = [-Infinity, -Infinity];
  const previous = [null, null];
  const laneEnds = Array(lanes).fill(-Infinity);
  for (const note of notes) {
    assert.ok(note.hand === 0 || note.hand === 1);
    assert.ok(note.hand === 0 ? note.lane <= center : note.lane >= center);
    const travel = Math.abs(note.lane - previous[note.hand]);
    assert.ok(note.time >= free[note.hand] + Math.max(0, travel - 1) * 0.035 - 1e-7);
    assert.ok(note.time >= laneEnds[note.lane] + 0.125 - 1e-7);
    previous[note.hand] = note.lane;
    laneEnds[note.lane] = note.end;
    free[note.hand] = note.end + 0.115;
  }
}

test("J/K and F/D conflicts move to the free thumb, including the recovery interval", () => {
  for (const [held, blocked] of [[3, 4], [1, 0]]) {
    const original = [
      { lane: held, time: 0, end: 2 },
      { lane: blocked, time: 1, end: 1 },
      { lane: blocked, time: 2.03, end: 2.03 }
    ];
    const notes = chart.forThumbs(original, 5, "normal");
    checkThumbs(notes, 5);
    assert.equal(notes.length, 3);
    assert.equal(notes[0].lane, held);
    for (const n of notes.slice(1)) assert.equal(n.lane, 4 - blocked);
    assert.equal(original[1].lane, blocked);
  }
});

test("a center hold reserves one consistent hand through the phrase on 5 and 7 lanes", () => {
  for (const count of [5, 7]) {
    const center = (count - 1) / 2;
    for (const side of [-1, 1]) {
      const notes = chart.forThumbs([{ lane: center, time: 0, end: 3 },
        ...[1, -1, 2, -2, 1].map((step, i) => ({
          time: (i + 1) * 0.4, end: (i + 1) * 0.4, lane: center + side * step
        }))], count, "hard");
      checkThumbs(notes, count);
      assert.equal(notes.length, 6);
      assert.equal(notes[0].lane, center);
      for (const n of notes.slice(1)) assert.ok((n.lane - center) * side > 0);
    }
    for (const level of difficulties) {
      checkThumbs(chart.grid(30, count, level, 160, 0.2), count);
    }
  }
});

test("the five demo levels increase density and keep all taps on the beat grid", () => {
  const beat = 60 / chart.demoBpm;
  for (const lanes of [5, 7]) {
    let previous = 0;
    for (const difficulty of difficulties) {
      const notes = chart.grid(0.5 + 48 * beat, lanes, difficulty, chart.demoBpm, 0.5);
      assert.ok(notes.length > previous);
      previous = notes.length;
      checkThumbs(notes, lanes);
      for (const n of notes) {
        const slot = (n.time - 0.5) * 4 / beat;
        assert.ok(Math.abs(slot - Math.round(slot)) < 1e-6);
      }
    }
  }
});

test("sparse ballad timing is preserved while Normal gains two-thumb accents", () => {
  const peaks = Array.from({ length: 32 }, (_, i) => ({
    time: i * 0.45, strength: 2 + (i % 4 === 0 ? 4 : 0), pitch: 60 + i % 5
  }));
  const easy = chart.fromPeaks(peaks, 15, 5, "easy");
  const normal = chart.fromPeaks(peaks, 15, 5, "normal");
  assert.ok(normal.length > easy.length);
  assert.deepEqual([...new Set(normal.map(n => n.time))], Array.from(easy, n => n.time));
  checkThumbs(normal, 5);
});

test("quiet subdivisions require rhythmic support and never fill a silent break", () => {
  const peaks = Array.from({ length: 16 }, (_, i) => ({
    time: 0.5 * i, strength: 5, pitch: 62 + i % 4,
    subdivisions: [{ time: 0.5 * i + 0.125, strength: 0.87 }, { time: 0.5 * i + 0.31, strength: 0.92 }]
  }));
  peaks.push({ time: 16, strength: 6, pitch: 60 });
  const base = chart.fromPeaks(peaks, 18, 5, "normal");
  const advanced = chart.fromPeaks(peaks, 18, 5, "master");
  assert.ok(base.every(n => peaks.some(p => p.time === n.time)));
  assert.ok(advanced.some(n => n.time === 0.125));
  assert.ok(!advanced.some(n => n.time > 7.5 && n.time < 16));
  assert.ok(!advanced.some(n => Math.abs(n.time % 0.5 - 0.31) < 1e-6));
  checkThumbs(advanced, 5);
  assert.deepEqual(advanced, chart.fromPeaks(peaks, 18, 5, "master"));
});

test("steady attacks and quieter subdivisions keep the same pulse", () => {
  for (const bpm of [60, 80, 100, 120, 140]) {
    for (const division of [1, 2, 4]) {
      const peaks = Array.from({ length: 120 }, (_, i) => ({
        time: i * 60 / bpm / division, strength: i % division ? 2 : 6
      }));
      assert.ok(Math.abs(chart.beatAt(peaks, 4) - 60 / bpm) < 0.01);
    }
  }
});

test("one unit per beat, with no separate head or tail and no drift after JSON export", () => {
  for (const beats of [1, 2, 4, 8]) {
    const note = chart.withBeats({ lane: 3, time: 0.5, end: 0.5 + beats * 0.5 }, 0.5);
    assert.equal(chart.units([note]), beats);
    assert.equal(note.beatEnds.at(-1), note.end);
    const saved = chart.toJson([note], 5, "beat", 10);
    const loaded = chart.fromJson(saved, 10).notes;
    assert.deepEqual(loaded[0].beatEnds, note.beatEnds);
  }
  const original = { formatVersion: 1, laneCount: 5, gridOriginUs: 0, ppq: 480,
    tempoPoints: [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }],
    notes: [{ lane: 3, kind: "hold", startTick: 0, endTick: 1920 }] };
  const notes = chart.fromJson(original, 5).notes;
  assert.deepEqual(Array.from(notes[0].beatEnds), [0.5, 1, 2, 3]);
  assert.equal(chart.units(notes), 4);
  assert.equal(chart.units(chart.fromJson(chart.toJson(notes, 5, "change", 5), 5).notes), 4);
});

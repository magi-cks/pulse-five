"use strict";

const PulseChart = (() => {
  const keys = { 5: ["D", "F", "Space", "J", "K"], 7: ["S", "D", "F", "Space", "J", "K", "L"] };
  const ranks = ["Perfect+", "Perfect", "Great", "Good", "Miss"];
  const weights = [1000, 990, 700, 300, 0];
  const windowSeconds = 0.12;
  const demoBpm = 132;
  const thresholds = [0.022, 0.045, 0.08, windowSeconds];

  function judge(error) {
    const rank = thresholds.findIndex(limit => Math.abs(error) <= limit + 1e-9);
    return rank < 0 ? 4 : rank;
  }

  function assign(times, laneCount, difficulty, duration, holds) {
    const paths = laneCount === 7 ? [0, 2, 4, 6, 5, 3, 1, 2, 5, 4, 1, 3, 6, 0] : [0, 1, 3, 4, 2, 3, 1, 0, 4, 3, 2, 1];
    const occupied = Array(laneCount).fill(-1);
    const notes = [];
    for (const [index, time] of times.entries()) {
      if (time < 0 || time > duration - 0.06) continue;
      const lane = paths[index % paths.length];
      if (time - occupied[lane] < 0.14) continue;
      const hold = holds && difficulty !== "easy" && index % 11 === 7 && time + holds < duration - 0.15;
      const end = hold ? time + holds : time;
      notes.push({ lane, time, end });
      occupied[lane] = end;
      if (difficulty !== "easy" && index % (difficulty === "hard" ? 7 : 12) === 3) {
        const other = (lane + Math.ceil(laneCount / 2)) % laneCount;
        if (time - occupied[other] >= 0.14) {
          notes.push({ lane: other, time, end: time });
          occupied[other] = time;
        }
      }
    }
    return notes;
  }

  function grid(duration, laneCount, difficulty, bpm, firstBeat) {
    if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400 || !Number.isFinite(firstBeat) || firstBeat < 0 || firstBeat >= duration) {
      throw new Error("BPM은 20~400, 첫 박자는 곡 길이 안에서 입력하세요.");
    }
    const beat = 60 / bpm;
    const step = beat * { easy: 2, normal: 1, hard: 0.5 }[difficulty];
    const times = [];
    for (let i = 0; firstBeat + i * step < duration; i++) times.push(firstBeat + i * step);
    return assign(times, laneCount, difficulty, duration, Math.max(0.3, 2 * beat));
  }

  async function analyze(buffer) {
    const channels = Array.from({ length: Math.min(buffer.numberOfChannels, 2) }, (_, index) => buffer.getChannelData(index));
    const stride = Math.max(1, Math.floor(buffer.sampleRate / 12000));
    const hop = Math.round(buffer.sampleRate / 100);
    const count = Math.floor(buffer.length / hop);
    const flux = new Float32Array(count);
    let previousBass = 0;
    let previousHigh = 0;
    const low = channels.map(() => 0);
    const alpha = 1 - Math.exp(-2 * Math.PI * 180 * stride / buffer.sampleRate);
    for (let frame = 0; frame < count; frame++) {
      let bass = 0;
      let high = 0;
      for (let i = frame * hop; i < (frame + 1) * hop; i += stride) {
        for (let c = 0; c < channels.length; c++) {
          const sample = channels[c][i];
          low[c] += alpha * (sample - low[c]);
          bass += Math.abs(low[c]);
          high += Math.abs(sample - low[c]);
        }
      }
      const windowSize = Math.ceil(hop / stride) * channels.length;
      const bassLevel = Math.log1p(40 * bass / windowSize);
      const highLevel = Math.log1p(60 * high / windowSize);
      flux[frame] = Math.max(0, bassLevel - previousBass) + 0.9 * Math.max(0, highLevel - previousHigh);
      previousBass = bassLevel;
      previousHigh = highLevel;
      if (frame % 1000 === 999) await new Promise(resolve => setTimeout(resolve, 0));
    }

    const peaks = [];
    for (let i = 0; i < count - 1; i++) {
      if (flux[i] <= flux[i + 1] || (i > 0 && flux[i] <= flux[i - 1])) continue;
      const first = Math.max(0, i - 16);
      const last = Math.min(count - 1, i + 16);
      let nearby = 0;
      for (let j = first; j <= last; j++) nearby += flux[j];
      const threshold = 0.045 + 1.6 * nearby / (last - first + 1);
      if (flux[i] > threshold) peaks.push({ time: i * hop / buffer.sampleRate, strength: flux[i] / threshold });
    }
    return peaks;
  }

  function fromPeaks(peaks, duration, laneCount, difficulty) {
    const gap = { easy: 0.50, normal: 0.28, hard: 0.15 }[difficulty];
    const selected = [];
    for (const peak of peaks) {
      const last = selected.at(-1);
      if (!last || peak.time - last.time >= gap) selected.push(peak);
      else if (peak.strength > last.strength && (selected.length < 2 || peak.time - selected.at(-2).time >= gap)) {
        selected[selected.length - 1] = peak;
      }
    }
    return assign(selected.map(peak => peak.time), laneCount, difficulty, duration, 0);
  }

  function lowerBound(items, time) {
    let first = 0;
    let end = items.length;
    while (first < end) {
      const middle = Math.floor((first + end) / 2);
      if (items[middle].time < time) first = middle + 1;
      else end = middle;
    }
    return first;
  }

  function nearestOnset(peaks, time, radius = 0.12) {
    const index = lowerBound(peaks, time);
    const before = peaks[index - 1];
    const after = peaks[index];
    const beforeDistance = before ? time - before.time : Infinity;
    const afterDistance = after ? after.time - time : Infinity;
    const nearest = beforeDistance <= afterDistance ? before : after;
    return nearest && Math.min(beforeDistance, afterDistance) <= radius + 1e-9 ? nearest : null;
  }

  function waveform(buffer) {
    const hop = Math.max(1, Math.floor(buffer.sampleRate / 100), Math.ceil(buffer.length / 200000));
    const bins = new Float32Array(Math.ceil(buffer.length / hop));
    const stride = Math.max(1, Math.ceil(buffer.length / 1500000));
    // Bound the work for long buffers and keep each channel's transients visible.
    for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel++) {
      const samples = buffer.getChannelData(channel);
      for (let bin = 0; bin < bins.length; bin++) {
        const first = bin * hop;
        const last = Math.min(buffer.length, first + hop) - 1;
        let peak = Math.max(bins[bin], Math.abs(samples[last]));
        for (let index = first; index <= last; index += stride) peak = Math.max(peak, Math.abs(samples[index]));
        bins[bin] = Math.min(1, peak);
      }
    }
    return { bins, secondsPerBin: hop / buffer.sampleRate };
  }

  function fromJson(chart, duration) {
    if (!chart || chart.formatVersion !== 1 || ![5, 7].includes(chart.laneCount) || !Number.isSafeInteger(chart.ppq) || chart.ppq < 1 ||
        !Number.isSafeInteger(chart.gridOriginUs) || !Array.isArray(chart.tempoPoints) || !chart.tempoPoints.length || chart.tempoPoints.length > 10000 ||
        !Array.isArray(chart.notes) || !chart.notes.length || chart.notes.length > 100000) {
      throw new Error("Pulse Five v1 형식의 5레인 또는 7레인 채보 JSON이 필요합니다.");
    }
    const tempos = chart.tempoPoints.map((point, i, points) => {
      if (!point || !Number.isSafeInteger(point.tick) || (i === 0 ? point.tick !== 0 : point.tick <= points[i - 1].tick) ||
          !Number.isFinite(point.bpm) || point.bpm < 20 || point.bpm > 400) throw new Error("채보의 BPM 또는 템포 위치를 확인하세요.");
      return { ...point, rate: 60 / (point.bpm * chart.ppq), time: chart.gridOriginUs / 1000000 };
    });
    for (let i = 1; i < tempos.length; i++) {
      const previous = tempos[i - 1];
      tempos[i].time = previous.time + (tempos[i].tick - previous.tick) * previous.rate;
    }
    function seconds(tick) {
      let lo = 0;
      let hi = tempos.length;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (tempos[mid].tick <= tick) lo = mid;
        else hi = mid;
      }
      const tempo = tempos[lo];
      return tempo.time + (tick - tempo.tick) * tempo.rate;
    }

    const notes = chart.notes.map(note => {
      if (!note || !Number.isInteger(note.lane) || note.lane < 0 || note.lane >= chart.laneCount ||
          !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.endTick) ||
          !((note.kind === "tap" && note.startTick === note.endTick) || (note.kind === "hold" && note.startTick < note.endTick))) {
        throw new Error("채보에 유효하지 않은 노트가 있습니다.");
      }
      const time = seconds(note.startTick);
      const end = seconds(note.endTick);
      if (time < 0 || end > duration) throw new Error("채보의 노트가 음악 길이를 벗어납니다.");
      return { lane: note.lane, time, end };
    }).sort((a, b) => a.time - b.time || a.lane - b.lane);
    const last = Array(chart.laneCount).fill(-1);
    for (const note of notes) {
      if (last[note.lane] >= note.time) throw new Error("같은 레인에 겹치는 노트가 있습니다.");
      last[note.lane] = note.end;
    }
    return { laneCount: chart.laneCount, name: typeof chart.name === "string" ? chart.name.slice(0, 90) : "가져온 채보", notes };
  }

  function toJson(notes, laneCount, name, duration) {
    if (!Number.isFinite(duration) || duration <= 0 || ![5, 7].includes(laneCount) ||
        !Array.isArray(notes) || notes.length === 0 || notes.length > 100000) {
      throw new Error("노트가 1개 이상인 5레인 또는 7레인 채보를 내보낼 수 있습니다.");
    }

    const ppq = 960;
    // A constant export grid gives a quarter millisecond per tick.
    const bpm = 250;
    const secondsPerTick = 60 / (ppq * bpm);
    let lastTick = Math.floor(duration / secondsPerTick);
    if (lastTick * secondsPerTick > duration) lastTick--;
    if (!Number.isSafeInteger(lastTick)) throw new Error("곡 길이가 내보낼 수 있는 범위를 벗어납니다.");
    const tick = seconds => Math.min(lastTick, Math.round(seconds / secondsPerTick));
    const exported = notes.map(note => {
      if (!note || !Number.isInteger(note.lane) || note.lane < 0 || note.lane >= laneCount ||
          !Number.isFinite(note.time) || !Number.isFinite(note.end) || note.time < 0 || note.end < note.time || note.end > duration) {
        throw new Error("레인 번호와 노트 시간이 곡의 범위 안에 있어야 합니다.");
      }
      const kind = note.end > note.time ? "hold" : "tap";
      const startTick = tick(note.time);
      const endTick = tick(note.end);
      if (kind === "hold" && endTick === startTick) throw new Error("내보내려는 롱노트의 길이가 너무 짧습니다.");
      return { lane: note.lane, kind, startTick, endTick };
    }).sort((a, b) => a.startTick - b.startTick || a.lane - b.lane);

    const chart = {
      formatVersion: 1,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 90) : "편집한 채보",
      laneCount,
      ppq,
      gridOriginUs: 0,
      tempoPoints: [{ tick: 0, bpm }],
      notes: exported.map((note, index) => ({ id: `n${index + 1}`, ...note }))
    };
    fromJson(chart, duration);
    return chart;
  }

  function demo(context) {
    const beat = 60 / demoBpm;
    const rate = 24000;
    const buffer = context.createBuffer(1, Math.ceil((0.5 + 48 * beat + 0.6) * rate), rate);
    const samples = buffer.getChannelData(0);
    let seed = 2311;
    const noise = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2147483648 - 1;
    };
    const melody = [72, 75, 79, 82, 77, 75, 70, 67, 70, 74, 77, 79, 72, 77, 75, 70];
    const bass = [48, 45, 46, 43];
    const sine = (frequency, t) => Math.sin(2 * Math.PI * frequency * t);
    const hz = midi => 440 * 2 ** ((midi - 69) / 12);
    for (let event = 0; event < 96; event++) {
      const start = Math.round((0.5 + event * beat / 2) * rate);
      const pitch = hz(melody[event % melody.length]);
      const root = hz(bass[Math.floor(event / 8) % bass.length]);
      const finish = Math.min(samples.length, start + Math.floor(beat * rate * 0.94));
      for (let i = start; i < finish; i++) {
        const t = (i - start) / rate;
        const attack = Math.min(1, t * 240);
        const hat = noise() * 0.13 * Math.exp(-75 * t);
        const lead = (sine(pitch, t) + 0.22 * sine(2 * pitch, t)) * 0.13 * Math.exp(-17 * t);
        const kick = event % 2 === 0 ? 0.47 * sine(50 + 80 * Math.exp(-35 * t), t) * Math.exp(-19 * t) : 0;
        const low = event % 2 === 0 ? 0.17 * sine(root, t) * Math.exp(-9 * t) : 0;
        const snare = event % 4 === 2 ? 0.18 * noise() * Math.exp(-31 * t) : 0;
        samples[i] += attack * (hat + lead + kick + low + snare);
      }
    }
    return buffer;
  }

  return { keys, ranks, weights, windowSeconds, demoBpm, judge, grid, analyze, fromPeaks, lowerBound, nearestOnset, waveform, fromJson, toJson, demo };
})();

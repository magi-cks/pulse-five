"use strict";

const PulseChart = (() => {
  const keys = { 5: ["D", "F", "Space", "J", "K"], 7: ["S", "D", "F", "Space", "J", "K", "L"] };
  const ranks = ["Perfect", "Great", "Good", "Miss"];
  const miss = ranks.length - 1;
  const weights = [1000, 700, 300, 0];
  const windowSeconds = 0.14;
  const demoBpm = 132;
  const thresholds = [0.045, 0.08, windowSeconds];
  // Easy and Normal use the timing profiles of the earlier Normal and Hard.
  // The upper tiers select shorter intervals and arrange accents in phrases.
  const levels = {
    easy:   { density: 0.43, minGap: 0.18,  maxGap: 0.32,  minHold: 0.39, rest: 0.15,  tier: 0 },
    normal: { density: 0.25, minGap: 0.11,  maxGap: 0.19,  minHold: 0.32, rest: 0.115, tier: 0 },
    hard:   { density: 0.21, minGap: 0.105, maxGap: 0.16,  minHold: 0.32, rest: 0.115, tier: 1, chordGap: 3.5 },
    expert: { density: 0.17, minGap: 0.09,  maxGap: 0.125, minHold: 0.32, rest: 0.115, tier: 2, chordGap: 2.05 },
    master: { density: 0.13, minGap: 0.075, maxGap: 0.10,  minHold: 0.32, rest: 0.115, tier: 3, chordGap: 0.9 }
  };

  function judge(error) {
    const rank = thresholds.findIndex(limit => Math.abs(error) <= limit + 1e-9);
    return rank < 0 ? miss : rank;
  }

  function percentage(score) {
    return Math.round(score / 10000);
  }

  function grade(score) {
    const percent = percentage(score);
    if (percent <= 50) return "F";
    const band = Math.floor((percent - 51) / 10);
    const within = (percent - 51) % 10 + 1;
    return "DCBAS"[band] + (within <= 3 ? "-" : within <= 7 ? "" : "+");
  }

  // A beat is scored when it has been held. Keep the measured tail as the
  // last checkpoint, even if the singer ends a little before or after a beat.
  function withBeats(note, beat) {
    if (note.end === note.time) return note;
    const count = Math.max(1, Math.round((note.end - note.time) / beat + 1e-7));
    const beatEnds = Array.from({ length: count }, (_, i) =>
      i === count - 1 ? note.end : note.time + (i + 1) * beat);
    return { ...note, beatEnds };
  }

  function beatAt(peaks, time) {
    return pulseInterval(peaks, lowerBound(peaks, time - 5), lowerBound(peaks, time + 8), 0.5);
  }

  function units(notes) {
    return notes.reduce((sum, note) => sum + (note.beatEnds?.length ?? 1), 0);
  }

  function assign(times, laneCount, difficulty, duration, beat) {
    const paths = laneCount === 7 ? [0, 2, 4, 6, 5, 3, 1, 2, 5, 4, 1, 3, 6, 0] : [0, 1, 3, 4, 2, 3, 1, 0, 4, 3, 2, 1];
    const occupied = Array(laneCount).fill(-1);
    const notes = [];
    for (const [index, time] of times.entries()) {
      if (time < 0 || time > duration - 0.06) continue;
      const lane = paths[index % paths.length];
      if (time - occupied[lane] < 0.14) continue;
      const hold = index % 11 === 7 && time + 2 * beat < duration - 0.15;
      const end = hold ? time + 2 * beat : time;
      notes.push(withBeats({ lane, time, end }, beat));
      occupied[lane] = end;
      if (index % (difficulty === "normal" ? 7 : 12) === 3) {
        const other = (lane + Math.ceil(laneCount / 2)) % laneCount;
        if (time - occupied[other] >= 0.14) {
          notes.push({ lane: other, time, end: time });
          occupied[other] = time;
        }
      }
    }
    return notes;
  }

  function grid(duration, laneCount, difficulty, bpm, firstBeat, thumbs = true) {
    if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400 || !Number.isFinite(firstBeat) || firstBeat < 0 || firstBeat >= duration) {
      throw new Error("BPM은 20~400, 첫 박자는 곡 길이 안에서 입력하세요.");
    }
    const beat = 60 / bpm;
    const { tier } = levels[difficulty];
    if (tier) {
      // Separate bursts from chord passages so both thumbs can recover.
      const attacks = [];
      const melody = [60, 63, 67, 70, 65, 63, 58, 55, 58, 62, 65, 67, 60, 65, 63, 58];
      for (let i = 0; firstBeat + i * beat / 4 < duration - 0.06; i++) {
        const time = firstBeat + i * beat / 4;
        const slot = i % 16;
        const fill = Math.floor(i / 16) % 2 === 1;
        const start = fill ? [0, 10, 6, 2][tier] : [0, 16, 12, 8][tier];
        if (i % 2 && (beat / 4 < 0.065 || slot < start || slot === 15)) continue;
        const sustain = i % 32 === 4 && time + beat * 2 < duration;
        attacks.push({ time, beat, pitch: melody[Math.floor(i / 2) % melody.length],
          strength: slot === 0 ? 6 : i % 4 === 0 ? 4 : i % 2 === 0 ? 2 : 1,
          sustainEnd: sustain ? time + beat * 2 : null });
      }
      return arrange(attacks, duration, laneCount, difficulty, thumbs);
    }
    const step = beat * (difficulty === "easy" ? 1 : 0.5);
    const times = [];
    for (let i = 0; firstBeat + i * step < duration; i++) times.push(firstBeat + i * step);
    const notes = assign(times, laneCount, difficulty, duration, beat);
    return thumbs ? forThumbs(notes, laneCount, difficulty) : notes;
  }

  // A thumb owns its whole side until its hold and recovery time have ended.
  // Space belongs to exactly one hand, chosen once for the whole note.
  function forThumbs(notes, laneCount, difficulty) {
    const center = (laneCount - 1) / 2;
    const { rest, tier } = levels[difficulty];
    const hands = [null, null];
    const laneEnds = Array(laneCount).fill(-Infinity);
    const result = [];
    for (const [index, note] of notes.entries()) {
      const { time, end } = note;
      let best = null;
      for (const hand of [0, 1]) {
        const prior = hands[hand];
        const other = hands[1 - hand];
        const gap = prior ? time - prior.end : Infinity;
        if (gap < rest - 1e-7) continue;
        const direction = hand ? 1 : -1;
        // When a thumb is occupied, mirror its part onto the free side.
        const distance = Math.abs(note.lane - center);
        const target = center + direction * distance;
        let sideCost = target === note.lane ? 0 : 3;
        if (distance === 0) {
          // Keep the hand that has more work during this hold available.
          for (let i = index + 1; i < notes.length && notes[i].time < end + rest; i++) {
            if ((notes[i].lane - center) * direction > 0) sideCost++;
          }
        }
        for (let step = 0; step <= center; step++) {
          const lane = center + direction * step;
          if (time - laneEnds[lane] < 0.125 - 1e-7) continue;
          if (!step && distance && other && other.end > time) continue;
          const travel = prior ? Math.abs(lane - prior.lane) : 0;
          if (gap < rest + 0.035 * Math.max(0, travel - 1) - 1e-7) continue;
          let cost = sideCost + Math.abs(lane - target);
          if (gap < 0.27) cost += 0.35 * travel;
          if (gap < 0.45 && !travel && !(tier >= 2 && gap >= 0.18 && note.repeat)) cost += 1.25;
          if (!best || cost < best.cost) best = { hand, lane, cost };
        }
      }
      // No spare thumb for a third accent. Do not shift the musical attack.
      if (!best) continue;
      const placed = { ...note, lane: best.lane, hand: best.hand };
      delete placed.repeat;
      laneEnds[best.lane] = end;
      hands[best.hand] = placed;
      result.push(placed);
    }
    return result.sort((a, b) => a.time - b.time || a.lane - b.lane);
  }

  // Downsample each channel separately and accumulate spectral power so stereo phase
  // cancellation does not hide an instrument. The Hann window is centered on the
  // timestamp used for the chart and editor.
  function spectrumReader(size) {
    const real = new Float64Array(size);
    const imag = new Float64Array(size);
    const reversed = new Uint16Array(size);
    const window = new Float64Array(size);
    const cosine = new Float64Array(size / 2);
    const sine = new Float64Array(size / 2);
    for (let i = 0; i < size; i++) {
      reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) * size / 2);
      window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size);
      if (i < size / 2) {
        cosine[i] = Math.cos(2 * Math.PI * i / size);
        sine[i] = -Math.sin(2 * Math.PI * i / size);
      }
    }
    return (samples, power) => {
      for (let i = 0; i < size; i++) real[reversed[i]] = samples[i] * window[i];
      imag.fill(0);
      for (let span = 2; span <= size; span *= 2) {
        const half = span / 2;
        const step = size / span;
        for (let block = 0; block < size; block += span) {
          for (let j = 0; j < half; j++) {
            const a = block + j;
            const b = a + half;
            const k = j * step;
            const r = cosine[k] * real[b] - sine[k] * imag[b];
            const v = sine[k] * real[b] + cosine[k] * imag[b];
            real[b] = real[a] - r;
            imag[b] = imag[a] - v;
            real[a] += r;
            imag[a] += v;
          }
        }
      }
      for (let k = 1; k < power.length; k++) power[k] += real[k] * real[k] + imag[k] * imag[k];
    };
  }

  // Keep several simultaneous tones so a new piano attack can be heard under
  // a sustained vocal and a short accent need not prematurely end the vocal.
  const voices = 5;

  function toneLevel(pitches, levels, frame, tone) {
    const offset = frame * voices;
    for (let i = offset; i < offset + voices; i++) {
      if (Math.abs(pitches[i] - tone) <= 0.9) return levels[i];
    }
    return 0;
  }

  function attackTone(pitches, levels, frame, count) {
    const before = Math.max(0, frame - 3);
    // Allow a few frames for the pitched part of a note to emerge after
    // the initial percussion burst. Short clicks still use their onset time.
    const after = Math.min(count - 1, frame + 4);
    const offset = after * voices;
    let best = 0;
    let tone = null;
    for (let i = offset; i < offset + voices && levels[i]; i++) {
      const pitch = pitches[i];
      const prior = frame < 3 ? 0 : toneLevel(pitches, levels, before, pitch);
      const rise = levels[i] - prior;
      if (rise < 0.28 * levels[i]) continue;
      const follow = toneLevel(pitches, levels, Math.min(count - 1, frame + 8), pitch);
      // Prefer a new, stable fundamental over one of its harmonics.
      const score = (rise + Math.min(levels[i], follow)) / (1 + 0.18 * (i - offset));
      if (score > best) {
        best = score;
        tone = pitch;
      }
    }
    return tone;
  }

  function trackRelease(pitches, levels, frame, count, tone, seconds, duration) {
    const start = Math.min(count - 1, frame + 4);
    const tolerance = Math.ceil(0.07 / seconds);
    let lastTone = start;
    let maximum = toneLevel(pitches, levels, start, tone);
    // Bound the lookahead even on extremely long, continuous drones.
    const limit = Math.min(count, frame + Math.ceil(5 / seconds));
    for (let j = start + 1; j < limit && j - lastTone <= tolerance; j++) {
      const level = toneLevel(pitches, levels, j, tone);
      if (level < Math.max(0.0018, maximum * 0.14)) continue;
      if (j - start > tolerance) {
        const prior = toneLevel(pitches, levels, j - 3, tone);
        if (prior && level > 1.9 * prior && prior < maximum * 0.48) break;
      }
      lastTone = j;
      maximum = Math.max(maximum, level);
    }
    return (lastTone - frame) * seconds >= 0.26 ? Math.min(duration, lastTone * seconds) : null;
  }

  async function analyze(buffer) {
    const size = 512;
    const bins = size / 2;
    const stride = Math.max(1, Math.round(buffer.sampleRate / 11025));
    const rate = buffer.sampleRate / stride;
    const hop = Math.min(size / 2, Math.max(1, Math.round(rate * 0.015)));
    const seconds = hop / rate;
    const count = Math.ceil(buffer.length / (stride * hop));
    const channels = Array.from({ length: Math.min(buffer.numberOfChannels, 2) }, (_, i) => buffer.getChannelData(i));
    const windows = channels.map(() => new Float32Array(size));
    const transform = spectrumReader(size);
    const power = new Float64Array(bins);
    const magnitude = new Float64Array(bins);
    let previous = new Float64Array(bins);
    let compressed = new Float64Array(bins);
    const flux = new Float32Array(count);
    const energy = new Float32Array(count);
    const pitches = new Float32Array(count * voices);
    const levels = new Float32Array(count * voices);
    const pitchScores = new Float64Array(voices);
    const bass = new Float32Array(count);
    const treble = new Float32Array(count);
    const hz = rate / size;
    const firstPitch = Math.max(2, Math.ceil(90 / hz));
    const lastPitch = Math.min(bins - 2, Math.floor(1600 / hz));
    const scale = 4 / (size * Math.sqrt(channels.length));
    let lastYield = performance.now();

    for (let frame = 0; frame < count; frame++) {
      power.fill(0);
      for (let c = 0; c < channels.length; c++) {
        const samples = windows[c];
        if (frame) samples.copyWithin(0, hop);
        // A box average before decimation limits high-frequency folding.
        const from = frame ? size - hop : 0;
        let offset = (frame * hop - size / 2 + from) * stride;
        for (let i = from; i < size; i++, offset += stride) {
          let sum = 0;
          if (offset >= 0) {
            const end = Math.min(buffer.length, offset + stride);
            for (let k = offset; k < end; k++) sum += channels[c][k];
          }
          samples[i] = sum / stride;
        }
        transform(samples, power);
      }

      let full = 0;
      let low = 0;
      let high = 0;
      let mid = 0;
      for (let k = 1; k < bins; k++) {
        magnitude[k] = Math.sqrt(power[k]) * scale;
        full += power[k];
        if (k * hz < 210) low += power[k];
        if (k * hz >= 1500) high += power[k];
        if (k >= firstPitch && k <= lastPitch) mid += power[k];
        compressed[k] = Math.log1p(65 * magnitude[k]);
        // Overlap neighbouring frequencies so vocal vibrato alone is not a new attack.
        const reference = Math.max(previous[k], previous[k - 1], previous[k + 1] || 0);
        flux[frame] += Math.max(0, compressed[k] - reference);
      }
      [previous, compressed] = [compressed, previous];
      energy[frame] = full;
      bass[frame] = full > 0 ? low / full : 0;
      treble[frame] = full > 0 ? high / full : 0;

      pitchScores.fill(0);
      const offset = frame * voices;
      for (let k = firstPitch; k <= lastPitch; k++) {
        if (power[k] <= power[k - 1] || power[k] < power[k + 1] ||
            power[k] < mid * 0.009 || magnitude[k] < 0.0018) continue;
        // Harmonic support and a mild middle-register preference help a sung
        // or played line stay visible when the mix has a sustained bass part.
        const harmonic = magnitude[k] + 0.5 * (magnitude[2 * k] || 0) + 0.25 * (magnitude[3 * k] || 0);
        const score = harmonic * Math.min(1.5, Math.sqrt(k * hz / 300));
        if (score <= pitchScores[voices - 1]) continue;
        let rank = voices - 1;
        while (rank > 0 && score > pitchScores[rank - 1]) {
          pitchScores[rank] = pitchScores[rank - 1];
          pitches[offset + rank] = pitches[offset + rank - 1];
          levels[offset + rank] = levels[offset + rank - 1];
          rank--;
        }
        pitchScores[rank] = score;
        const a = Math.log(Math.max(1e-12, magnitude[k - 1]));
        const b = Math.log(magnitude[k]);
        const d = Math.log(Math.max(1e-12, magnitude[k + 1]));
        const fine = Math.max(-0.5, Math.min(0.5, (a - d) / (2 * (a + d - 2 * b) || -1)));
        pitches[offset + rank] = 69 + 12 * Math.log2((k + fine) * hz / 440);
        levels[offset + rank] = magnitude[k];
      }
      if (frame % 64 === 63 && performance.now() - lastYield > 25) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }

    const events = [];
    const softAttacks = [];
    const similar = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= 0.95;
    const lead = frame => pitches[frame * voices];
    // The trailing half-window is padded with silence. A file cut mid-note
    // otherwise looks like a broadband attack at the very end of the song.
    for (let i = 0; i * hop + size / 2 < buffer.length / stride; i++) {
      let strength = 0;
      if (flux[i] >= (flux[i - 1] || 0) && flux[i] > (flux[i + 1] || 0)) {
        const first = Math.max(0, i - 12);
        const last = Math.min(count - 1, i + 12);
        let sum = 0;
        for (let j = first; j <= last; j++) sum += flux[j];
        const threshold = 0.10 + 1.7 * sum / (last - first + 1);
        if (flux[i] > threshold) strength = flux[i] / threshold;
        else if (i >= 2 && i + 2 < count && flux[i] > threshold * 0.62 &&
                 energy[i + 2] > energy[i - 2] * 0.85) {
          softAttacks.push({ time: i * seconds, strength: flux[i] / threshold,
            bass: bass[i + 1], treble: treble[i + 1], power: Math.sqrt(energy[i + 1]) });
        }
      }
      // Keep persistent legato pitch changes even without a separate attack.
      if (!strength && i >= 2 && i + 2 < count && similar(lead(i - 2), lead(i - 1)) &&
          !similar(lead(i - 1), lead(i)) && similar(lead(i), lead(i + 1)) && similar(lead(i), lead(i + 2)) &&
          energy[i + 2] > 0.35 * energy[i - 2] &&
          toneLevel(pitches, levels, i - 2, lead(i)) < levels[i * voices] * 0.55) strength = 1.45;
      if (!strength) continue;
      const before = Math.max(0, i - 2);
      const after = Math.min(count - 1, i + 2);
      // A rapid release can briefly spread energy into adjacent spectral bins.
      // Do not create a tap for the fading edge of the same pitched sound.
      if (i >= 2 && energy[after] < energy[before] * 0.3 && (!lead(after) || similar(lead(before), lead(after)))) continue;
      const previousEvent = events.at(-1);
      if (previousEvent && (i - previousEvent.frame) * seconds < 0.075) {
        if (strength > previousEvent.strength) events[events.length - 1] = { frame: i, strength };
      } else events.push({ frame: i, strength });
    }

    const peaks = [];
    for (const event of events) {
      const i = event.frame;
      const tone = attackTone(pitches, levels, i, count);
      const time = i * seconds;
      const sustainEnd = tone ? trackRelease(pitches, levels, i, count, tone, seconds, buffer.duration) : null;
      peaks.push({ time, strength: event.strength, pitch: tone || null, sustainEnd,
        power: Math.sqrt(energy[Math.min(count - 1, i + 1)]),
        bass: bass[Math.min(count - 1, i + 1)], treble: treble[Math.min(count - 1, i + 1)] });
    }
    // Keep quieter transients separate from the tempo and melody estimates.
    for (const hit of softAttacks) {
      const index = lowerBound(peaks, hit.time);
      const before = peaks[index - 1];
      const after = peaks[index];
      if (!before || !after || hit.time - before.time < 0.09 || after.time - hit.time < 0.09) continue;
      (before.subdivisions ??= []).push(hit);
    }
    return peaks;
  }

  function fromPeaks(peaks, duration, laneCount, difficulty, thumbs = true) {
    const valid = peaks.filter(peak => Number.isFinite(peak.time) && peak.time >= 0 && peak.time < duration && Number.isFinite(peak.strength) && peak.strength > 0);
    const profile = levels[difficulty];
    const attacks = selectAttacks(valid, profile);
    return arrange(profile.tier >= 2 ? addSubdivisions(attacks, profile) : attacks, duration, laneCount, difficulty, thumbs);
  }

  function addSubdivisions(attacks, profile) {
    const result = [];
    for (const [i, p] of attacks.entries()) {
      result.push(p);
      if (!p.subdivisions || !attacks[i + 1]) continue;
      const span = attacks[i + 1].time - p.time;
      const step = p.beat / 4;
      // Both accents must support the same grid. Keep the actual transient
      // time, and never synthesize extra strikes in silence or during a rest.
      if (span > p.beat * 1.1 || Math.abs(span - Math.round(span / step) * step) > 0.04) continue;
      for (const hit of p.subdivisions) {
        if (hit.strength < (profile.tier === 2 ? 0.82 : 0.62)) continue;
        const offset = hit.time - p.time;
        if (Math.abs(offset - Math.round(offset / step) * step) > 0.025) continue;
        if (hit.time - result.at(-1).time < Math.max(0.09, step * 0.75)) continue;
        result.push({ ...hit, beat: p.beat });
      }
    }
    return result;
  }

  // Choose the strongest local accents first so an earlier, weaker beat
  // cannot consume the space needed for the chorus downbeat.
  function chordAccents(attacks, profile, thumbs) {
    const { tier, chordGap, rest } = profile;
    const powers = attacks.map(p => p.power || 0).sort((a, b) => a - b);
    const reference = powers[Math.floor(powers.length * 0.75)] || 1;
    let reservedUntil = -Infinity;
    const candidates = attacks.map((peak, i) => {
      if (thumbs && peak.time < reservedUntil + rest) return null;
      if (thumbs && Number.isFinite(peak.pitch) && peak.sustainEnd - peak.time >= profile.minHold) reservedUntil = peak.sustainEnd;
      const level = Math.min(1.5, (peak.power ?? reference) / reference);
      const layered = Math.min(peak.bass || 0, peak.treble || 0);
      const score = Math.log1p(peak.strength) + level * 0.65 + Math.min(0.5, layered * 4);
      return { i, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score || a.i - b.i);
    const selected = new Set();
    const limit = Math.ceil(attacks.length * [0, 0.20, 0.34, 0.54][tier]);
    for (const { i } of candidates.slice(0, limit)) {
      const p = attacks[i];
      if (i && p.time - attacks[i - 1].time < rest) continue;
      if (i + 1 < attacks.length && attacks[i + 1].time - p.time < rest) continue;
      const gap = Math.max(0.38, p.beat * chordGap);
      let crowded = false;
      for (let j = lowerBound(attacks, p.time - gap); j < attacks.length && attacks[j].time < p.time + gap; j++) {
        if (selected.has(j) && Math.abs(attacks[j].time - p.time) < gap - 1e-6) {
          crowded = true;
          break;
        }
      }
      if (!crowded) selected.add(i);
    }
    return selected;
  }

  function arrange(attacks, duration, laneCount, difficulty, thumbs) {
    if (!attacks.length) return [];
    const profile = levels[difficulty];
    const fingers = thumbs || difficulty === "easy" ? 2 : 3;
    const chords = profile.tier ? chordAccents(attacks, profile, thumbs) : null;
    const pitches = attacks.map(peak => peak.pitch).filter(Number.isFinite).sort((a, b) => a - b);
    const low = pitches[Math.floor((pitches.length - 1) * 0.08)] ?? 60;
    const high = pitches[Math.ceil((pitches.length - 1) * 0.92)] ?? 72;
    const strengths = attacks.map(peak => peak.strength).sort((a, b) => a - b);
    const accent = Math.max(strengths[Math.floor((strengths.length - 1) * 0.82)], strengths[Math.floor(strengths.length / 2)] * 1.25);
    // On slow tracks every attack can already fit Easy. Mark a few stronger
    // beats with a second thumb on Normal instead of filling the gaps.
    const sparse = difficulty === "normal" && attacks.length >= 12 && attacks.every((p, i) => {
      const easyGap = Math.min(levels.easy.maxGap, Math.max(levels.easy.minGap, p.beat * levels.easy.density));
      return !i || p.time - attacks[i - 1].time >= easyGap - 1e-7;
    });
    const center = (laneCount - 1) / 2;
    const laneEnds = Array(laneCount).fill(-Infinity);
    const notes = [];
    let lastMelody = null;
    let lastChord = -Infinity;
    let lastTail = -Infinity;
    let lastLane = -1;
    let lastTime = -Infinity;
    let runLength = 0;
    let repeated = false;

    function availableLane(target, time, excludeNear = null) {
      let best = -1;
      let bestCost = Infinity;
      for (let lane = 0; lane < laneCount; lane++) {
        if (time - laneEnds[lane] < 0.125) continue;
        if (excludeNear !== null && Math.abs(lane - excludeNear) < 2) continue;
        let cost = Math.abs(lane - target);
        if (excludeNear === null) {
          const travel = Math.abs(lane - lastLane);
          const gap = time - lastTime;
          if (!travel && gap < 0.62 && !repeated) cost += 1.3;
          if (gap < 0.37 && !runLength) cost += Math.max(0, travel - 2) * 1.15;
        }
        if (cost < bestCost) {
          bestCost = cost;
          best = lane;
        }
      }
      return best;
    }

    for (const [i, peak] of attacks.entries()) {
      const { time, beat } = peak;
      const active = laneEnds.filter(end => end > time).length;
      if (active >= fingers) continue;
      const pitched = Number.isFinite(peak.pitch);
      let target = center;
      if (pitched) {
        const pitchCenter = (low + high) / 2;
        target = Math.round(center + (peak.pitch - pitchCenter) * (laneCount - 1) / Math.max(7, high - low));
        if (lastMelody && time - lastMelody.time < beat * 2.5) {
          const interval = peak.pitch - lastMelody.pitch;
          if (Math.abs(interval) >= 0.85) {
            if (interval > 0) target = Math.max(lastMelody.lane + 1, target);
            else target = Math.min(lastMelody.lane - 1, target);
          }
        }
      } else {
        // Bass attacks stay under the left hand, bright transients under the right.
        const color = (peak.treble ?? 0) - (peak.bass ?? 0);
        target = Math.round(center + center * Math.max(-1, Math.min(1, color * 1.8)));
      }
      // Keep fast runs on alternating hands. Short trills use the inner
      // pair; longer bursts fan out to neighbouring lanes at higher levels.
      const gap = time - lastTime;
      const quick = Math.min(0.28, beat * 0.55);
      const nextGap = (attacks[i + 1]?.time ?? Infinity) - time;
      const inRun = profile.tier && !active && gap <= quick && (runLength || nextGap <= quick);
      runLength = inRun ? runLength + 1 : 0;
      const samePitch = pitched && lastMelody && Math.abs(peak.pitch - lastMelody.pitch) < 0.8;
      repeated = profile.tier >= 2 && !repeated && !active && samePitch && gap >= 0.18 &&
        gap <= 0.34 && lastMelody.time === lastTime && lastLane !== center && !chords.has(i);
      if (repeated) target = lastLane;
      else if (inRun) {
        const direction = lastLane < center ? 1 : -1;
        const spread = profile.tier === 1 ? 1 : 1 + Math.floor(runLength / 2) % Math.min(center, profile.tier);
        target = center + direction * spread;
      }
      target = Math.max(0, Math.min(laneCount - 1, target));
      const lane = availableLane(target, time);
      if (lane < 0) continue;

      // Preserve measured tails and leave a finger available for accompaniment.
      const tail = Math.min(duration, peak.sustainEnd ?? time);
      const hold = pitched && tail - time >= profile.minHold && active < fingers - 1 && (!thumbs || !profile.tier || time - lastTail >= profile.rest);
      if (hold) lastTail = tail;
      const end = hold ? tail : time;
      const note = withBeats({ lane, time, end }, beat);
      if (repeated && thumbs) note.repeat = true;
      notes.push(note);
      laneEnds[lane] = end;
      lastLane = lane;
      lastTime = time;
      if (pitched) lastMelody = { pitch: peak.pitch, time, lane };

      const layered = peak.bass > 0.12 && peak.treble > 0.12;
      const slowAccent = sparse && i > 0 && peak.strength >= strengths[Math.floor(strengths.length / 2)] &&
        time - lastChord >= beat * 8;
      const double = chords ? chords.has(i) : !hold && (slowAccent ||
        (layered && peak.strength >= accent && time - lastChord >= beat * 1.5));
      if (double && active + 1 < fingers) {
        const other = availableLane(lane < center ? laneCount - 1 : 0, time, lane);
        if (other >= 0) {
          notes.push({ lane: other, time, end: time });
          laneEnds[other] = time;
          lastChord = time;
        }
      }
    }
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return thumbs ? forThumbs(notes, laneCount, difficulty) : notes;
  }

  function pulseInterval(peaks, first, last, fallback) {
    // Estimate the local pulse from recurring onset intervals. Also score
    // half beats so a constant hi-hat does not double the perceived tempo.
    const votes = new Float64Array(112);
    for (let i = first + 1; i < last; i++) {
      for (let j = i - 1; j >= first; j--) {
        const interval = peaks[i].time - peaks[j].time;
        if (interval > 1.08) break;
        if (interval < 0.16) continue;
        const bin = Math.round(interval * 100);
        const weight = Math.min(12, peaks[j].strength, peaks[i].strength);
        for (let d = -2; d <= 2; d++) votes[bin + d] += weight * (1 - 0.32 * Math.abs(d));
      }
    }
    let period = fallback;
    let best = 0;
    for (let i = 32; i <= 108; i++) {
      // Give subdivisions a small tie break only. A strong half-beat bonus
      // makes even a steady 120 BPM pulse score as 60 BPM.
      const tempoWeight = 1 - 0.32 * Math.abs(Math.log2(i / 54));
      const score = (votes[i] + 0.08 * votes[Math.round(i / 2)]) * tempoWeight;
      if (votes[i] >= 2 && score > best) {
        best = score;
        period = i / 100;
      }
    }
    return period;
  }

  // Score timing separately from fingering. Reward pulse-consistent passages,
  // but preserve expressive attack times and sustained or accented offbeats.
  function selectAttacks(peaks, profile) {
    const scores = new Float64Array(peaks.length + 1);
    const previous = new Int32Array(peaks.length + 1);
    const periods = new Float64Array(peaks.length);
    let beat = 0.52;
    let updateAt = -Infinity;
    for (let i = 0; i < peaks.length; i++) {
      const peak = peaks[i];
      if (peak.time >= updateAt) {
        const first = lowerBound(peaks, peak.time - 5);
        const last = lowerBound(peaks, peak.time + 8);
        beat = pulseInterval(peaks, first, last, beat);
        updateAt = peak.time + 3;
      }
      periods[i] = beat;
      const gap = Math.max(profile.minGap, Math.min(profile.maxGap, beat * profile.density));
      const eligible = lowerBound(peaks, peak.time - gap + 1e-7);
      const held = Number.isFinite(peak.sustainEnd) && peak.sustainEnd - peak.time >= profile.minHold;
      let support = 0;
      for (const offset of [-beat, -beat / 2, beat / 2, beat]) {
        const neighbour = nearestOnset(peaks, peak.time + offset, 0.045);
        if (neighbour) support += 1 - Math.abs(neighbour.time - peak.time - offset) / 0.045;
      }
      const salience = Math.log1p(peak.strength) + 0.36 * support + (held ? 1.6 : 0);
      const score = scores[eligible] + salience - profile.density;
      if (score > scores[i]) {
        scores[i + 1] = score;
        previous[i + 1] = eligible;
      } else {
        scores[i + 1] = scores[i];
        previous[i + 1] = -1;
      }
    }
    const selected = [];
    for (let i = peaks.length; i > 0;) {
      if (previous[i] < 0) i--;
      else {
        selected.push({ ...peaks[i - 1], beat: periods[i - 1] });
        i = previous[i];
      }
    }
    return selected.reverse();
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

  function fromJson(chart, duration, peaks = []) {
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
      if (time < 0 || end > duration || (note.kind === "hold" && end <= time)) throw new Error("채보의 노트가 음악 길이를 벗어납니다.");
      const parsed = { lane: note.lane, time, end };
      if (note.kind === "tap") return parsed;
      if (note.beatTicks !== undefined) {
        if (!Array.isArray(note.beatTicks) || note.beatTicks.some((tick, i) =>
          !Number.isSafeInteger(tick) || tick <= (i ? note.beatTicks[i - 1] : note.startTick) || tick >= note.endTick)) {
          throw new Error("롱노트의 박자 위치를 확인하세요.");
        }
        return { ...parsed, beatEnds: [...note.beatTicks.map(seconds), end] };
      }
      // Older editor exports used a fixed 250 BPM grid solely for storage.
      if (peaks.length && chart.ppq === 960 && tempos.length === 1 && tempos[0].bpm === 250 &&
          chart.gridOriginUs === 0 && /^n\d+$/.test(note.id)) {
        return withBeats(parsed, beatAt(peaks, time));
      }
      return { ...parsed, startTick: note.startTick, endTick: note.endTick };
    }).sort((a, b) => a.time - b.time || a.lane - b.lane);
    const last = Array(chart.laneCount).fill(-1);
    for (const note of notes) {
      if (last[note.lane] >= note.time) throw new Error("같은 레인에 겹치는 노트가 있습니다.");
      last[note.lane] = note.end;
    }
    // Calculate after checking for overlaps. Each checkpoint follows the
    // tempo map even when the BPM changes in the middle of a hold.
    for (const note of notes) {
      if (note.startTick === undefined) continue;
      const { startTick, endTick } = note;
      const count = Math.max(1, Math.round((endTick - startTick) / chart.ppq));
      note.beatEnds = Array.from({ length: count }, (_, i) =>
        i === count - 1 ? note.end : seconds(startTick + (i + 1) * chart.ppq));
      delete note.startTick;
      delete note.endTick;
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
      const result = { lane: note.lane, kind, startTick, endTick };
      if (kind === "hold" && note.beatEnds) result.beatTicks = note.beatEnds.slice(0, -1).map(tick);
      return result;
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
    // A soft hi-hat outlines the subdivisions used by the advanced demo.
    for (let i = 3; i < 192; i += 2) {
      if (i % 16 === 15 || i % 32 < 8) continue;
      const start = Math.round((0.5 + i * beat / 4) * rate);
      for (let j = 0; j < rate * 0.06; j++) {
        samples[start + j] += noise() * 0.055 * Math.exp(-85 * j / rate);
      }
    }
    return buffer;
  }

  return { keys, ranks, miss, weights, windowSeconds, demoBpm, judge, percentage, grade, grid, analyze, fromPeaks, forThumbs, beatAt, withBeats, units,
    lowerBound, nearestOnset, waveform, fromJson, toJson, demo };
})();

#!/usr/bin/env python3
"""
ManaTeca Duelli — Fantasy Ambient Soundtrack Synthesizer
Generates 10 high-fidelity, polyphonic, royalty-free / CC0 ambient musical loops (22.05 kHz stereo 16-bit PCM WAV)
Completely offline, deterministic, and musical with chords, gentle plucks, pads, and seamless looping.
"""

import os
import wave
import struct
import math
import random

SAMPLE_RATE = 22050
DURATION = 24.0  # 24-second seamless ambient loops
TOTAL_SAMPLES = int(SAMPLE_RATE * DURATION)
OUTPUT_DIR = "public/audio/tracks"

def note_freq(midi_pitch):
    return 440.0 * (2.0 ** ((midi_pitch - 69) / 12.0))

def soft_clip(x):
    # Smooth cubic soft limiter
    if x > 1.0:
        return 1.0
    if x < -1.0:
        return -1.0
    return 1.5 * x - 0.5 * (x ** 3)

def generate_track(name, base_chord_pitches, melody_pitches, mood):
    print(f"Synthesizing {name} ({mood})...")
    left_buf = [0.0] * TOTAL_SAMPLES
    right_buf = [0.0] * TOTAL_SAMPLES

    # 1. Warm Detuned Chorused Pad Chords
    for idx, pitch in enumerate(base_chord_pitches):
        freq = note_freq(pitch)
        # 3 detuned voices for stereo width
        pan = (idx / max(1, len(base_chord_pitches) - 1)) * 1.4 - 0.7  # -0.7 to +0.7
        l_gain = 0.5 * (1.0 - pan)
        r_gain = 0.5 * (1.0 + pan)
        amp = 0.08 / (1.0 + 0.15 * idx)

        for i in range(TOTAL_SAMPLES):
            t = i / SAMPLE_RATE
            # Slow subtle swell LFO
            swell = 0.8 + 0.2 * math.sin(2.0 * math.pi * 0.08 * t + idx * 1.2)
            # Voice 1 (center)
            v1 = math.sin(2.0 * math.pi * freq * t)
            # Voice 2 (+detune)
            v2 = 0.7 * math.sin(2.0 * math.pi * (freq * 1.002) * t + 0.5)
            # Voice 3 (sub or overtone)
            v3 = 0.4 * math.sin(2.0 * math.pi * (freq * 0.5 if freq > 180 else freq * 2.0) * t + 1.0)
            
            sample = (v1 + v2 + v3) * amp * swell
            left_buf[i] += sample * l_gain
            right_buf[i] += sample * r_gain

    # 2. Musical Plucks / Arpeggios / Bell Notes
    # Generate notes placed at musical intervals within the loop
    rng = random.Random(hash(name) & 0xffffffff)
    num_notes = 16  # Every 1.5 seconds approx
    step = DURATION / num_notes

    for n in range(num_notes):
        note_time = n * step + rng.uniform(-0.15, 0.15)
        pitch = rng.choice(melody_pitches)
        freq = note_freq(pitch)
        start_sample = int(note_time * SAMPLE_RATE) % TOTAL_SAMPLES
        note_pan = rng.uniform(-0.6, 0.6)
        l_gain = 0.5 * (1.0 - note_pan)
        r_gain = 0.5 * (1.0 + note_pan)
        velocity = rng.uniform(0.08, 0.16)

        # Pluck duration: 2.2 seconds decay
        decay_samples = int(2.5 * SAMPLE_RATE)
        for s in range(decay_samples):
            target_idx = (start_sample + s) % TOTAL_SAMPLES
            tau = s / SAMPLE_RATE
            # Pluck harmonics (fundamental + 2nd + 3rd + bell overtone)
            env = math.exp(-tau * 1.8)
            bell_sample = (
                math.sin(2.0 * math.pi * freq * tau) +
                0.5 * math.sin(2.0 * math.pi * (freq * 2.001) * tau) * math.exp(-tau * 3.5) +
                0.25 * math.sin(2.0 * math.pi * (freq * 3.003) * tau) * math.exp(-tau * 5.0) +
                0.15 * math.sin(2.0 * math.pi * (freq * 4.25) * tau) * math.exp(-tau * 7.0)
            ) * env * velocity

            left_buf[target_idx] += bell_sample * l_gain
            right_buf[target_idx] += bell_sample * r_gain

    # 3. Soft Ambience Layer (organic breathing texture, no harsh noise)
    for i in range(TOTAL_SAMPLES):
        t = i / SAMPLE_RATE
        # Gentle binaural drift
        drift_l = 0.02 * math.sin(2.0 * math.pi * 0.04 * t)
        drift_r = 0.02 * math.sin(2.0 * math.pi * 0.043 * t + 0.8)
        left_buf[i] += drift_l
        right_buf[i] += drift_r

    # 4. Seamless Loop Crossfade at boundaries (50ms fade)
    fade_samples = int(SAMPLE_RATE * 0.05)
    for i in range(fade_samples):
        ratio = i / fade_samples
        # Smooth cosine blend between end and beginning
        blend_in = 0.5 * (1.0 - math.cos(math.pi * ratio))
        blend_out = 1.0 - blend_in
        # Symmetrize edges
        left_edge = left_buf[i] * blend_in + left_buf[TOTAL_SAMPLES - fade_samples + i] * blend_out
        right_edge = right_buf[i] * blend_in + right_buf[TOTAL_SAMPLES - fade_samples + i] * blend_out
        left_buf[i] = left_edge
        right_buf[i] = right_edge

    # 5. Normalize and write to 16-bit PCM WAV
    max_val = max(max(abs(x) for x in left_buf), max(abs(x) for x in right_buf), 0.001)
    scale = 0.82 / max_val  # Target -1.7 dB peak

    out_path = os.path.join(OUTPUT_DIR, f"{name}.wav")
    with wave.open(out_path, 'w') as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for i in range(TOTAL_SAMPLES):
            l = soft_clip(left_buf[i] * scale)
            r = soft_clip(right_buf[i] * scale)
            l_int = int(l * 32767)
            r_int = int(r * 32767)
            frames.extend(struct.pack('<hh', l_int, r_int))
        f.writeframes(frames)
    print(f"[OK] Saved {out_path} ({os.path.getsize(out_path):,} bytes)")

def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    tracks = [
        # 1. Forest: D Dorian elven harp & gentle chords (D3, F3, A3, C4, E4)
        ("forest", [50, 53, 57, 60, 64], [62, 65, 67, 69, 72, 74, 76, 77, 81], "D Dorian Elven Harp"),
        # 2. Temple: C minor solemn choir & bells (C3, G3, C4, Eb4, G4)
        ("temple", [48, 55, 60, 63, 67], [60, 63, 65, 67, 70, 72, 75], "C Minor Monastic Bowls"),
        # 3. Volcano: C Phrygian sub-bass & brass swells (C2, G2, Db3, F3, Ab3)
        ("volcano", [36, 43, 49, 53, 56], [49, 53, 55, 56, 60, 61, 65], "C Phrygian Magma Swells"),
        # 4. Abyss: Bb Lydian crystal glockenspiel (Bb2, F3, C4, E4, A4)
        ("abyss", [46, 53, 60, 64, 69], [64, 65, 69, 70, 72, 76, 77, 81], "Bb Lydian Aquatic Shimmer"),
        # 5. Arcane City: D Major majestic fanfare chords (D3, F#3, A3, D4, F#4)
        ("arcane_city", [50, 54, 57, 62, 66], [62, 66, 67, 69, 71, 74, 78], "D Major Arcane Fanfare"),
        # 6. Cemetery: A Natural Minor cathedral organ & cello (A2, E3, A3, C4, E4)
        ("cemetery", [45, 52, 57, 60, 64], [57, 60, 62, 64, 65, 69, 72], "A Minor Gothic Cathedral"),
        # 7. Desert: D Phrygian Dominant / Hijaz oud (D3, Eb3, F#3, A3, C4)
        ("desert", [50, 51, 54, 57, 60], [62, 63, 66, 67, 69, 72, 74, 75], "D Hijaz Mystic Dunes"),
        # 8. Sanctuary: F Major celestial choir & harp (F3, A3, C4, E4, G4)
        ("sanctuary", [53, 57, 60, 64, 67], [65, 69, 71, 72, 76, 77, 81], "F Major Celestial Sanctuary"),
        # 9. Void: Eb Diminished / Tritone cosmic mystery (Eb2, A2, Eb3, A3, C4)
        ("void", [39, 45, 51, 57, 60], [51, 57, 60, 63, 66, 69, 72], "Eb Diminished Cosmic Void"),
        # 10. Library: G Minor baroque scholarly warmth (G2, D3, Bb3, D4, F4)
        ("library", [43, 50, 58, 62, 65], [58, 62, 65, 67, 70, 74, 77], "G Minor Arcane Archive"),
    ]

    for name, chords, melody, mood in tracks:
        generate_track(name, chords, melody, mood)
    print("\nAll 10 fantasy ambient soundtracks synthesized successfully!")

if __name__ == "__main__":
    main()

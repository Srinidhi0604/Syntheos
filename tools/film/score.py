"""Soundtrack for the lysozyme film, synthesised here so nothing needs a licence. Times match HIT and events in lysozyme.js.
    python tools/film/score.py sound.wav"""
import sys, wave
import numpy as np

SR, LENGTH = 48000, 10.0
N = int(SR * LENGTH)
rng = np.random.default_rng(7)
time = np.arange(N) / SR
mix = np.zeros((N, 2))
FOLD, HEAT, FIRST, STEP, LAST = 4.0, 5.55, 6.72, 0.104, 8.32
PASSED = {8, 9, 10, 11, 14}  # which of the 15 changes passed, in the order they were tried


def put(at, sound, gain=1.0, pan=0.0):
    a = int(at * SR)
    sound = sound[: N - a]
    mix[a : a + len(sound), 0] += sound * gain * np.sqrt((1 - pan) / 2)
    mix[a : a + len(sound), 1] += sound * gain * np.sqrt((1 + pan) / 2)


def band(noise, low, high):
    spectrum = np.fft.rfft(noise)
    f = np.fft.rfftfreq(len(noise), 1 / SR)
    return np.fft.irfft(spectrum * np.exp(-((f / high) ** 4)) * (1 - np.exp(-((f / low) ** 4))), len(noise))


def hit(deep=1.0):
    t = np.arange(int(SR * 2.2)) / SR
    body = np.sin(2 * np.pi * (38 * t + 5.5 * (1 - np.exp(-t * 18)))) * np.exp(-t * 2.6)
    crack = band(rng.standard_normal(len(t)), 90, 2600) * np.exp(-t * 16)
    return np.tanh((body * 1.5 + crack * 0.5) * deep) * np.minimum(t * 700, 1)


def swell(seconds, low, high):
    t = np.linspace(0, 1, int(SR * seconds))
    air = band(rng.standard_normal(len(t)), low, high) * t**3.2
    tone = np.sin(2 * np.pi * np.cumsum(90 + 260 * t**2) / SR) * t**3 * 0.35
    return (air + tone) * np.minimum((1 - t) * 60, 1)


def bell(f, seconds=1.4):
    t = np.arange(int(SR * seconds)) / SR
    return sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * d) * g for k, d, g in ((1, 4, 1), (2.01, 7, 0.4), (3.98, 13, 0.18))) * np.minimum(t * 400, 1)


def chord(notes, start, end):
    env = np.clip((time - start) / 0.5, 0, 1) * np.clip((end - time) / 0.7, 0, 1)
    for i, f in enumerate(notes):
        for side, detune in ((0, 0.997), (1, 1.003)):
            wobble = 1 + 0.25 * np.sin(2 * np.pi * (0.13 + 0.05 * i) * time + i)
            mix[:, side] += (np.sin(2 * np.pi * f * detune * time) + 0.3 * np.sin(4 * np.pi * f * detune * time)) * env * wobble * 0.05


chord((55, 82.4, 110, 164.8), -1, 4.2)
chord((43.65, 87.3, 130.8, 220, 261.6), 3.9, 6.8)
chord((49, 98, 146.8, 196), 6.4, 8.8)
chord((55, 110, 164.8, 277.2, 329.6), 8.2, 10.6)
put(0.28, hit(0.7), 0.35)                              # the papers burst out
for i in range(70):                                    # and glitter
    put(0.3 + 0.9 * rng.random() ** 1.6, bell(1500 + 2600 * rng.random(), 0.25), 0.018, rng.uniform(-0.9, 0.9))
put(1.3, swell(0.36, 500, 5000), 0.16)
put(1.62, swell(0.62, 1200, 7000), 0.13)               # the scan
for i, f in enumerate((440, 554.4, 659.3, 880, 1108.7)):
    put(1.76 + i * 0.09, bell(f), 0.09, -0.5 + i * 0.25)  # five papers kept
put(FOLD - 1.45, swell(1.45, 120, 3800), 0.42)
put(FOLD, hit(1.3), 0.8)
put(4.72, bell(659.3), 0.13, -0.4)
put(5.10, bell(880), 0.13, 0.4)
put(HEAT - 0.5, swell(0.5, 200, 3000), 0.2)
put(HEAT, hit(1.0), 0.6)
put(HEAT, bell(523.3, 2), 0.13)
for i in range(15):
    if i in PASSED:
        put(FIRST + i * STEP, bell((659.3, 740, 880, 987.8, 1318.5)[sorted(PASSED).index(i)]), 0.17, 0.2)
    else:
        t = np.arange(int(SR * 0.16)) / SR
        put(FIRST + i * STEP, np.tanh(3 * np.sin(2 * np.pi * (140 * np.exp(-t * 9)) * t)) * np.exp(-t * 26), 0.24, -0.2)
put(LAST, hit(0.9), 0.55)
put(8.66, bell(554.4, 2), 0.1)

mix *= (np.minimum(time / 0.02, 1) * np.clip((LENGTH - time) / 0.35, 0, 1))[:, None]
mix = np.tanh(mix * 1.25)
mix *= 0.84 / np.abs(mix).max()
with wave.open(sys.argv[1], "wb") as out:
    out.setnchannels(2), out.setsampwidth(2), out.setframerate(SR)
    out.writeframes((mix * 32767).astype("<i2").tobytes())

// Minimal WAV decoding/encoding for the transcription pipeline (no dependencies). Any PCM/float WAV in, mono samples out; 16 kHz mono PCM16 WAV out.
export type DecodedWav = { sampleRate: number; channels: number; bitsPerSample: number; audioFormat: number; samples: Float32Array };

function readAscii(view: DataView, offset: number, length: number) {
  return Array.from({ length }, (_, index) => String.fromCharCode(view.getUint8(offset + index))).join("");
}

export function decodeWav(bytes: Uint8Array): DecodedWav {
  if (bytes.length < 44 || readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, 4) !== "RIFF" || readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 8, 4) !== "WAVE") {
    throw new Error("Unsupported WAV format: not a RIFF/WAVE file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLength = view.getUint32(offset + 4, true);
    const chunkData = offset + 8;
    if (chunkId === "fmt " && chunkLength >= 16 && chunkData + 16 <= view.byteLength) {
      audioFormat = view.getUint16(chunkData, true);
      channels = view.getUint16(chunkData + 2, true);
      sampleRate = view.getUint32(chunkData + 4, true);
      bitsPerSample = view.getUint16(chunkData + 14, true);
    } else if (chunkId === "data") {
      dataOffset = chunkData;
      dataLength = Math.min(chunkLength, view.byteLength - chunkData);
      break;
    }
    offset = chunkData + chunkLength + (chunkLength % 2);
  }
  if (dataOffset < 0 || !channels || !sampleRate || !bitsPerSample || ![1, 3].includes(audioFormat)) throw new Error("Unsupported WAV format");
  const bytesPerSample = Math.ceil(bitsPerSample / 8);
  const frameBytes = bytesPerSample * channels;
  if (!frameBytes || dataLength < frameBytes) throw new Error("WAV audio data is empty");
  const frames = Math.floor(dataLength / frameBytes);
  const mono = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const sampleOffset = dataOffset + frame * frameBytes + channel * bytesPerSample;
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(sampleOffset, true);
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(sampleOffset) - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(sampleOffset, true) / 32768;
      } else if (bitsPerSample === 24) {
        const value = view.getUint8(sampleOffset) | (view.getUint8(sampleOffset + 1) << 8) | (view.getInt8(sampleOffset + 2) << 16);
        sample = value / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(sampleOffset, true) / 2147483648;
      } else {
        throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
      }
      sum += Number.isFinite(sample) ? sample : 0;
    }
    mono[frame] = Math.max(-1, Math.min(1, sum / channels));
  }
  return { sampleRate, channels, bitsPerSample, audioFormat, samples: mono };
}

export function resample(samples: Float32Array, sourceRate: number, targetRate: number) {
  if (sourceRate === targetRate) return samples;
  const targetLength = Math.max(1, Math.round(samples.length * targetRate / sourceRate));
  const output = new Float32Array(targetLength);
  const ratio = sourceRate / targetRate;
  for (let index = 0; index < targetLength; index += 1) {
    const sourcePosition = index * ratio;
    const left = Math.floor(sourcePosition);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = sourcePosition - left;
    output[index] = samples[left] * (1 - fraction) + samples[right] * fraction;
  }
  return output;
}

export function encodePcm16Wav(samples: Float32Array, sampleRate = 16000) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, value: string) => value.split("").forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) view.setInt16(44 + index * 2, Math.max(-32768, Math.min(32767, Math.round(samples[index] * (samples[index] < 0 ? 32768 : 32767)))), true);
  return bytes;
}

/** The part of a decoded recording between two times, as a 16 kHz mono PCM16 WAV (what a transcription piece is sent as). */
export function sliceToWav(decoded: { samples: Float32Array; sampleRate: number }, fromSeconds: number, toSeconds: number) {
  const from = Math.max(0, Math.floor(fromSeconds * decoded.sampleRate));
  const to = Math.min(decoded.samples.length, Math.ceil(toSeconds * decoded.sampleRate));
  return encodePcm16Wav(resample(decoded.samples.subarray(from, to), decoded.sampleRate, 16000), 16000);
}

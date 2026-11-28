// Converts microphone audio to 16 kHz mono 16-bit PCM and sends ~100ms chunks.
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.buf = [];
    this.pos = 0;
  }
  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) this.buf.push(ch[i]);
    const out = [];
    while (this.pos + this.ratio <= this.buf.length) {
      const start = Math.floor(this.pos), end = Math.floor(this.pos + this.ratio);
      let sum = 0, n = 0;
      for (let j = start; j < Math.max(end, start + 1); j++) { sum += this.buf[j]; n++; }
      out.push(sum / n);
      this.pos += this.ratio;
    }
    const drop = Math.floor(this.pos);
    this.buf = this.buf.slice(drop);
    this.pos -= drop;
    this.pending = (this.pending || []).concat(out);
    if (this.pending.length >= 1600) {
      const chunk = this.pending.splice(0, 1600);
      const pcm = new Int16Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(pcm.buffer, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-processor', PCMProcessor);

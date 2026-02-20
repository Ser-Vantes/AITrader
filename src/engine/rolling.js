export class RollingWindow {
  constructor(windowMs) {
    this.windowMs = windowMs;
    this.data = [];
  }

  push(value, ts = Date.now()) {
    this.data.push({ value, ts });
    const cutoff = ts - this.windowMs;
    while (this.data.length && this.data[0].ts < cutoff) {
      this.data.shift();
    }
  }

  values() {
    return this.data.map(d => d.value);
  }

  clear() {
    this.data = [];
  }
}

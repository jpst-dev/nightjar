const MAX_LINES = 200;

function stamp(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** In-memory diagnostics of share sessions: the last 200 lines, each with a time prefix. */
export class ShareLog {
  private buf: string[] = [];

  add(line: string): void {
    this.buf.push(`${stamp(new Date())} ${line}`);
    if (this.buf.length > MAX_LINES) this.buf.splice(0, this.buf.length - MAX_LINES);
  }

  lines(): string[] {
    return [...this.buf];
  }
}

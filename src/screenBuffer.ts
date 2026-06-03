import { stripAnsi } from "./util";

export class ScreenBuffer {
  private lines: string[] = [""];

  constructor(
    private readonly maxLines = 1000,
    private readonly cols = 120,
  ) {}

  write(data: string): string {
    const plain = stripAnsi(data)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");
    const chunks = plain.split("\n");

    for (let i = 0; i < chunks.length; i += 1) {
      if (i === 0) {
        this.lines[this.lines.length - 1] += chunks[i];
      } else {
        this.lines.push(chunks[i]);
      }
    }

    if (this.lines.length > this.maxLines) {
      this.lines = this.lines.slice(-this.maxLines);
    }

    return plain;
  }

  snapshot(rows: number): string {
    return this.lines
      .slice(-rows)
      .map((line) => (line.length > this.cols * 4 ? `${line.slice(0, this.cols * 4)}…` : line))
      .join("\n");
  }
}


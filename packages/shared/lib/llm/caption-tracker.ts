// DOM blocks keep their identity while Meet revises or scrolls their text.
export class CaptionTracker {
  private blocks = new Map<string, { visible: string; prefix: string; ts: number }>();

  update(id: string, text: string, ts: number): string {
    const visible = text.replace(/\s+/g, ' ').trim();
    const previous = this.blocks.get(id);
    let prefix = previous?.prefix ?? '';
    if (previous && !visible.startsWith(previous.visible) && !previous.visible.startsWith(visible)) {
      const oldWords = previous.visible.split(' ');
      const newWords = visible.split(' ');
      for (let count = Math.min(oldWords.length, newWords.length); count >= 2; count--) {
        if (oldWords.slice(-count).join(' ') === newWords.slice(0, count).join(' ')) {
          prefix = [prefix, ...oldWords.slice(0, -count)].filter(Boolean).join(' ');
          break;
        }
      }
    }
    this.blocks.set(id, { visible, prefix, ts });
    // Keep a bounded cache even in long meetings with many DOM blocks.
    for (const [key, block] of this.blocks) if (ts - block.ts > 240_000) this.blocks.delete(key);
    return [prefix, visible].filter(Boolean).join(' ');
  }

  clear() {
    this.blocks.clear();
  }
}

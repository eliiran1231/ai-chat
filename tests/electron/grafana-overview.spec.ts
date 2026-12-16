import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dashboard } from '../../grafana/loki/overview.ts';

describe('Grafana overview', () => {
  it('keeps the importable dashboard in sync with the log catalog and generator', () => {
    const file = new URL('../../grafana/loki/ai-chat-overview.json', import.meta.url);
    expect(JSON.parse(readFileSync(file, 'utf8')), 'Run node grafana/loki/overview.ts').toEqual(dashboard);
  });

  it('keeps panels distinct and within the Grafana grid', () => {
    const occupied = new Set<string>();
    const ids = new Set<number>();
    for (const { id, gridPos: { x, y, w, h } } of dashboard.panels) {
      expect(ids.has(id)).toBe(false);
      ids.add(id);
      expect(x + w).toBeLessThanOrEqual(24);
      for (let col = x; col < x + w; col++) {
        for (let row = y; row < y + h; row++) {
          const cell = `${col},${row}`;
          expect(occupied.has(cell), `Panel ${id} overlaps another at ${cell}`).toBe(false);
          occupied.add(cell);
        }
      }
    }
  });
});

import { describe, it, expect, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';

describe('page-harness: timers da página', () => {
  it('cleanup cancela os timers pendentes e devolve as funções originais', async () => {
    const original = globalThis.setTimeout;
    const atrasado = vi.fn();
    const repetido = vi.fn();
    const harness = createPageHarness('404.html');
    setTimeout(atrasado, 5);
    setInterval(repetido, 5);

    harness.cleanup();
    await new Promise((r) => original(r, 30));

    expect(atrasado).not.toHaveBeenCalled();
    expect(repetido).not.toHaveBeenCalled();
    expect(globalThis.setTimeout).toBe(original);
  });
});

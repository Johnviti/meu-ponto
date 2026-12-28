import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { place, spotlight } from '../src/features/tour/place';
import { nextStep, TOURS } from '../src/features/tour/steps';
import { VIEWS } from '../src/lib/views';

const src = join(import.meta.dirname, '../src');
const screens = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(join(src, f), 'utf8'))
  .join('\n');

describe('tour', () => {
  it.each(VIEWS)('passa por todas as páginas do menu de $label', ({ key, pages }) => {
    const paths = new Set(TOURS[key].map((s) => s.path));
    for (const { to } of pages) expect(paths).toContain(to);
  });

  it('só aponta para o que existe nas telas', () => {
    const pages = VIEWS.flatMap((v) => v.pages.map((p) => `nav:${p.to}`));
    for (const step of Object.values(TOURS).flat())
      for (const name of [step.target, step.otherwise])
        if (name?.startsWith('nav:')) expect(pages).toContain(name);
        else if (name) expect(screens).toMatch(new RegExp(`data-tour=.*["']${name}["']`));
  });

  it('todo passo depois de um clique sabe onde está ou foi aberto por ele', () => {
    for (const steps of Object.values(TOURS))
      steps.forEach((step, i) => {
        if (step.click) expect(steps[i + 1]!.path ?? steps[i + 1]!.inner).toBeTruthy();
      });
  });

  it('sem ter no que clicar, pula a página interna', () => {
    const steps = TOURS.team;
    const click = steps.findIndex((s) => s.target === 'person-open');
    expect(steps[nextStep(steps, click, true)]!.inner).toBe(true);
    expect(steps[nextStep(steps, click, false)]!.target).toBe('nav:/equipe/solicitacoes');
  });

  it('mantém o cartão dentro da janela e, havendo espaço, fora do destaque', () => {
    const view = { width: 960, height: 640 };
    const card = { width: 348, height: 220 };
    for (const target of [
      { top: 72, left: 8, width: 75, height: 60 },
      { top: 90, left: 116, width: 820, height: 140 },
      { top: 460, left: 600, width: 340, height: 160 },
      { top: 100, left: 100, width: 850, height: 2000 },
    ]) {
      const spot = spotlight(target, view)!;
      const at = place(spot, card, view);
      expect(at.top).toBeGreaterThanOrEqual(16);
      expect(at.left).toBeGreaterThanOrEqual(16);
      expect(at.top + card.height).toBeLessThanOrEqual(view.height - 16);
      expect(at.left + card.width).toBeLessThanOrEqual(view.width - 16);
      const apart =
        at.top >= spot.top + spot.height ||
        at.top + card.height <= spot.top ||
        at.left >= spot.left + spot.width ||
        at.left + card.width <= spot.left;
      expect(apart).toBe(target.height < 2000);
    }
    expect(spotlight({ top: 900, left: 0, width: 50, height: 50 }, view)).toBeNull();
  });
});

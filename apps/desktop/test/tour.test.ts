import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { place, spotlight } from '../src/features/tour/place';
import { nextStep, tourOf } from '../src/features/tour/steps';
import { pageAt, settingsPath, viewAt, viewsFor } from '../src/lib/views';

const src = join(import.meta.dirname, '../src');
const screens = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(join(src, f), 'utf8'))
  .join('\n');

/** Cada tour com o menu de quem o vê: quem bate ponto e quem só gerencia. */
const tours = [true, false].flatMap((tracksTime) =>
  viewsFor({ roles: ['manager', 'hr'], tracksTime }).map(({ key, label, pages }) => ({
    ...{ label, pages, tracksTime },
    steps: tourOf(key, tracksTime),
  })),
);

describe('visões', () => {
  const menu = (views: ReturnType<typeof viewsFor>) => views.map((v) => v.key);

  it('quem não bate ponto só tem as de gestão, com as preferências em cada uma', () => {
    expect(menu(viewsFor({ roles: [], tracksTime: true }))).toEqual(['employee']);
    const views = viewsFor({ roles: ['manager', 'hr'], tracksTime: false });
    expect(menu(views)).toEqual(['team', 'hr']);
    expect(views.map(settingsPath)).toEqual(['/equipe/preferencias', '/rh/preferencias']);
    expect(viewAt('/rh/preferencias', views).key).toBe('hr');
    expect(pageAt('/rh/preferencias', views).title).toBe('Preferências');
    expect(viewAt('/', views).key).toBe('team');
  });

  it('sem papel e sem ponto sobram as preferências, e nenhum tour', () => {
    const [only, ...others] = viewsFor({ roles: [], tracksTime: false });
    expect(only.pages.map((p) => p.to)).toEqual(['/preferencias']);
    expect(others).toEqual([]);
    expect(tourOf(only.key, false)).toEqual([]);
  });
});

describe('tour', () => {
  it.each(tours)(
    'passa por todas as páginas de $label (ponto: $tracksTime)',
    ({ steps, pages }) => {
      const paths = new Set(steps.map((s) => s.path));
      for (const { to } of pages) expect(paths).toContain(to);
    },
  );

  it('só aponta para o que existe nas telas', () => {
    for (const { steps, pages } of tours)
      for (const name of steps.flatMap((s) => [s.target, s.otherwise]))
        if (name?.startsWith('nav:')) expect(pages.map((p) => `nav:${p.to}`)).toContain(name);
        else if (name) expect(screens).toMatch(new RegExp(`data-tour=.*["']${name}["']`));
  });

  it('a quem não bate ponto, não fala do próprio ponto', () => {
    for (const { steps } of tours.filter((t) => !t.tracksTime))
      expect(steps.map((s) => s.text).join(' ')).not.toMatch(/Meu ponto|seu próprio ponto/);
  });

  it('só o tour do RH ensina a cadastrar pessoas e a empresa', () => {
    const paths = (view: 'employee' | 'team' | 'hr') => tourOf(view, true).map((s) => s.path);
    for (const path of ['/rh/acessos', '/rh/empresa']) {
      expect(paths('hr')).toContain(path);
      expect([...paths('team'), ...paths('employee')]).not.toContain(path);
    }
  });

  it('todo passo depois de um clique sabe onde está ou foi aberto por ele', () => {
    for (const { steps } of tours)
      steps.forEach((step, i) => {
        if (step.click) expect(steps[i + 1]!.path ?? steps[i + 1]!.inner).toBeTruthy();
      });
  });

  it('sem ter no que clicar, pula a página interna', () => {
    const steps = tourOf('team', true);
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

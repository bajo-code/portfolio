// Dev server only: a selector for the /about hero's mask effect, so the candidates (S17) can be
// compared live (S17, S18). Loaded from main.tsx behind import.meta.env.DEV. Shift+E shows and hides it,
// remembered in this browser; hidden by default, it stays out of the scripted checks' way.
import type { Accessor } from 'solid-js';
import { EFFECTS, type AboutEffect } from './aboutHero';

export function mountDevEffect(effect: Accessor<AboutEffect>, setEffect: (effect: AboutEffect) => void) {
  const panel = document.createElement('div');
  panel.dataset.devEffect = '';
  panel.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:10000;display:flex;flex-wrap:wrap;max-width:calc(100vw - 16px);gap:4px;align-items:center;'
    + 'padding:6px 8px;border-radius:6px;background:rgba(0,0,0,0.75);color:#fff;font:12px/1.3 ui-monospace,Menlo,monospace';
  panel.append('effect');
  const buttons = EFFECTS.map((name) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.style.cssText = 'font:inherit;color:inherit;background:transparent;border:1px solid rgba(255,255,255,0.4);border-radius:4px;padding:2px 6px;cursor:pointer';
    button.addEventListener('click', () => { setEffect(name); mark(); });
    panel.append(button);
    return button;
  });
  // Keep presses and keys on the panel from reaching the scene and the page's shortcuts.
  for (const type of ['pointerdown', 'click', 'keydown'] as const) panel.addEventListener(type, (event) => event.stopPropagation());
  const shown = () => localStorage.getItem('devEffect') === '1';
  const apply = () => { panel.style.display = shown() ? 'flex' : 'none'; };
  apply();
  const toggle = (event: KeyboardEvent) => {
    if (!event.shiftKey || event.code !== 'KeyE' || event.target instanceof HTMLInputElement) return;
    localStorage.setItem('devEffect', shown() ? '0' : '1');
    apply();
  };
  window.addEventListener('keydown', toggle);
  document.body.append(panel);
  function mark() {
    buttons.forEach((button, n) => { button.style.background = EFFECTS[n] === effect() ? 'rgba(255,255,255,0.3)' : 'transparent'; });
  }
  mark();
  return () => {
    window.removeEventListener('keydown', toggle);
    panel.remove();
  };
}

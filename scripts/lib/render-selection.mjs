// Resolve one exact requested/default animation. Never inspect the animation list
// to choose a substitute; the renderer owns availability validation.
import { writeFileSync } from 'node:fs';
export function resolveRenderSelection(config = {}, entry = {}) {
  const requested = typeof config?.animation === 'string' ? config.animation : '';
  const indexed = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';
  const animation = requested.trim() ? requested : indexed;
  if (!animation.trim()) {
    return { status: 'blocked', code: 'NO_DEFAULT_SPINE_ANIMATION', animation: '' };
  }
  return { status: 'selected', code: null, animation };
}

export function resolveBlockedAnimation(selection, entry = {}) {
  const requested = typeof selection === 'string' ? selection : '';
  if (requested === '__SPINE_AUTO__') {
    return typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';
  }
  return requested;
}

export function writeRenderVerification(path, report) {
  writeFileSync(path, JSON.stringify(report, null, 2));
}

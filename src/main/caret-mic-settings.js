// src/main/caret-mic-settings.js
// Contract and validation for the experimental input mic pill settings. Pure module: no Electron
// dependency, imported by config snapshots, IPC validation and the pill itself.

const CARET_MIC_PALETTES = Object.freeze(['match', 'crimson', 'ocean', 'aurora', 'terminal']);
const CARET_MIC_PLACEMENTS = Object.freeze(['auto', 'above', 'below']);
const CARET_MIC_SPEEDS = Object.freeze(['slow', 'normal', 'fast']);

const CARET_MIC_DEFAULTS = Object.freeze({
  palette: 'match',
  scale: 1,
  opacity: 1,
  offsetX: 0,
  offsetY: 0,
  placement: 'auto',
  showCount: true,
  showCancel: true,
  strictFields: true,
  autoHideMs: 2000,
  fadeMs: 120,
  pollMs: 250,
  animations: true,
  ripple: true,
  breathing: true,
  recordingPulse: true,
  animationSpeed: 'normal'
});

function clampNumber(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function clampStep(value, fallback, min, max, step) {
  const clamped = clampNumber(value, fallback, min, max);
  return Math.round(clamped / step) * step;
}

/**
 * Validates and fills every input pill setting.
 * @param {object} [input]
 * @returns {object} Complete settings object with clamped values.
 */
function resolveCaretMicSettings(input) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    palette: CARET_MIC_PALETTES.includes(src.palette) ? src.palette : CARET_MIC_DEFAULTS.palette,
    scale: Number(clampStep(src.scale, CARET_MIC_DEFAULTS.scale, 0.8, 1.2, 0.05).toFixed(2)),
    opacity: Number(clampStep(src.opacity, CARET_MIC_DEFAULTS.opacity, 0.4, 1, 0.05).toFixed(2)),
    offsetX: Math.round(clampNumber(src.offsetX, CARET_MIC_DEFAULTS.offsetX, -24, 24)),
    offsetY: Math.round(clampNumber(src.offsetY, CARET_MIC_DEFAULTS.offsetY, -24, 24)),
    placement: CARET_MIC_PLACEMENTS.includes(src.placement) ? src.placement : CARET_MIC_DEFAULTS.placement,
    showCount: src.showCount !== false,
    showCancel: src.showCancel !== false,
    strictFields: src.strictFields !== false,
    autoHideMs: Math.round(clampStep(src.autoHideMs, CARET_MIC_DEFAULTS.autoHideMs, 0, 10000, 500)),
    fadeMs: Math.round(clampNumber(src.fadeMs, CARET_MIC_DEFAULTS.fadeMs, 60, 400)),
    pollMs: Math.round(clampStep(src.pollMs, CARET_MIC_DEFAULTS.pollMs, 100, 500, 25)),
    animations: src.animations !== false,
    ripple: src.ripple !== false,
    breathing: src.breathing !== false,
    recordingPulse: src.recordingPulse !== false,
    animationSpeed: CARET_MIC_SPEEDS.includes(src.animationSpeed) ? src.animationSpeed : CARET_MIC_DEFAULTS.animationSpeed
  };
}

module.exports = {
  CARET_MIC_PALETTES,
  CARET_MIC_PLACEMENTS,
  CARET_MIC_SPEEDS,
  CARET_MIC_DEFAULTS,
  resolveCaretMicSettings
};

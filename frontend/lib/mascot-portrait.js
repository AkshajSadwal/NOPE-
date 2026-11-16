// All small avatars share one portrait captured from the actual Three.js model.
// They need neither animation loops nor additional WebGL contexts.
let portrait = null;
const listeners = new Set();
export const getMascotPortrait = () => portrait;
export const getServerPortrait = () => null;
export const subscribePortrait = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export function publishMascotPortrait(image) {
  if (portrait) return;
  portrait = image;
  listeners.forEach((listener) => listener());
}

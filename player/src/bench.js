// A helper for somebody who builds with both hands: the screen stays on. It is a setting and off until the reader turns it on.
import { say } from './lang.js';

/** Why the screen cannot be kept on here, as a sentence; '' when it can. Browsers do it only for a page from https or from this computer. */
export function whyNotAwake() {
  if (!window.isSecureContext) return say('It works only when the manual is opened from an https address. Until then, set a longer screen time on your device.');
  if (!('wakeLock' in navigator)) return say('This browser cannot do it.');
  const rules = document.permissionsPolicy || document.featurePolicy, name = 'screen-wake-lock';
  if (rules && rules.features && rules.features().includes(name) && !rules.allowsFeature(name)) return say('The web site around this page does not allow it.');
  return '';
}

const AWAKE_MIN = 60;                          // without a touch for as long as this, the screen may go dark after all

export class Awake {
  constructor(changed = () => {}) {
    this.on = false;
    this.lock = null;
    this.asking = false;
    this.refused = false;                      // the browser said no when it was asked last (battery saver, for one)
    this.changed = changed;                    // called when that changes
    this.last = Date.now();
    setInterval(() => { if (this.lock && Date.now() - this.last > AWAKE_MIN * 60000) this.let(); }, 60000);      // the reader has gone home
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.hold(); });      // the browser lets go when the page is hidden
  }

  set(on) {
    if (on === this.on) return;
    const was = this.refused;
    this.on = on;
    this.refused = false;
    if (on) this.hold();
    else this.let();
    if (was) this.changed();
  }

  let() { if (this.lock) this.lock.release().catch(() => {}); this.lock = null; }

  /** The reader did something: from here on the time counts again. */
  touch() { this.last = Date.now(); this.hold(); }

  /** Ask for it, unless it is there: the browser takes it away when the page is hidden or the battery is low. */
  async hold() {
    if (!this.on || this.asking || (this.lock && !this.lock.released) || document.hidden || whyNotAwake()) return;
    this.asking = true;
    const was = this.refused;
    try {
      const lock = await navigator.wakeLock.request('screen');
      this.refused = false;
      if (this.on) this.lock = lock; else lock.release().catch(() => {});      // turned off again meanwhile
    } catch { this.refused = this.on; }
    this.asking = false;
    if (this.refused !== was) this.changed();
  }
}

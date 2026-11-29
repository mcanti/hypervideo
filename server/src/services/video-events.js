import { EventEmitter } from 'node:events';

/** Emits "saved" after every committed change to the video database. */
export const videoChanges = new EventEmitter();
videoChanges.setMaxListeners(0);

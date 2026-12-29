/** Wait before a completed row starts fading out. */
const ROW_LEAVE_DELAY_MS = 800;
/** Length of the fade-out itself. */
const ROW_LEAVE_FADE_MS = 200;
const ROW_LEAVE_BUFFER_MS = 50;
/** How long a completed row must stay mounted: delay + fade + a small buffer. */
const ROW_LEAVE_MS = ROW_LEAVE_DELAY_MS + ROW_LEAVE_FADE_MS + ROW_LEAVE_BUFFER_MS;
/** How long an uncompleted row's full-color sprite preview stays up. */
const SPRITE_PREVIEW_HOLD_MS = 2000;
/** Length of the sprite preview's fade in & out. */
const SPRITE_PREVIEW_FADE_MS = 200;

export {
  ROW_LEAVE_DELAY_MS,
  ROW_LEAVE_FADE_MS,
  ROW_LEAVE_MS,
  SPRITE_PREVIEW_FADE_MS,
  SPRITE_PREVIEW_HOLD_MS,
};

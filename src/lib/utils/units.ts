/** Conversions between units, so each number is named once. */
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

const SECONDS_PER_HOUR = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
const SECONDS_PER_DAY = SECONDS_PER_HOUR * HOURS_PER_DAY;
const MS_PER_HOUR = MS_PER_SECOND * SECONDS_PER_HOUR;
const MS_PER_DAY = MS_PER_SECOND * SECONDS_PER_DAY;

/** The whole, as a percentage. */
const FULL_PERCENT = 100;

/** The base that writes bytes & hashes as hexadecimal text. */
const HEX_RADIX = 16;

export {
  BYTES_PER_KB,
  BYTES_PER_MB,
  FULL_PERCENT,
  HEX_RADIX,
  HOURS_PER_DAY,
  MS_PER_DAY,
  MS_PER_HOUR,
  MS_PER_SECOND,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
};

// Incremented on every logout so in-flight token refreshes can detect that the session
// they started under has ended. Intentionally imports nothing (avoids circular imports).
let epoch = 0;

export const getSessionEpoch = (): number => epoch;

export const bumpSessionEpoch = (): number => {
  epoch += 1;
  return epoch;
};

/** Injectable clock so time-based rules are deterministic in tests. */
export const clock = {
    now: (): Date => new Date(),
};

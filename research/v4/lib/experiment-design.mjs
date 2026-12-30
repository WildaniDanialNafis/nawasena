export function seededRandom(seedValue) {
  const text = String(seedValue);
  let seed = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    seed = Math.imul(seed ^ text.charCodeAt(index), 16777619) >>> 0;
  }
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function addDays(iso, amount) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function chooseWeighted(random, items) {
  const roll = random();
  let cumulative = 0;
  for (const [value, weight] of items) {
    cumulative += weight;
    if (roll < cumulative) return value;
  }
  return items.at(-1)[0];
}

export function buildWorkloadRequests({ pattern, count, seed, baseDate, roomCount = 80, guestCount = 500 }) {
  if (!Number.isInteger(count) || count < 1) throw new Error("Request count must be a positive integer.");
  if (!["hotspot", "mixed", "distributed"].includes(pattern)) throw new Error(`Unknown workload pattern: ${pattern}`);
  const random = seededRandom(seed);
  const hotspotCount = pattern === "hotspot" ? count : pattern === "mixed" ? Math.max(1, Math.round(count * 0.30)) : 0;
  const lengthWeights = [[1, 0.16], [2, 0.29], [3, 0.24], [4, 0.14], [5, 0.09], [6, 0.05], [7, 0.03]];
  const requests = [];

  for (let index = 0; index < count; index += 1) {
    let roomId;
    let checkIn;
    let nights;
    if (index < hotspotCount) {
      roomId = 1;
      checkIn = baseDate;
      nights = 2;
    } else {
      roomId = 1 + Math.floor(random() * roomCount);
      checkIn = addDays(baseDate, Math.floor(random() * 60));
      nights = chooseWeighted(random, lengthWeights);
    }
    const userId = 1 + Math.floor(random() * guestCount);
    requests.push({ request_number: index + 1, user_id: userId, room_id: roomId, check_in: checkIn, check_out: addDays(checkIn, nights) });
  }
  return requests;
}

/** Randomized complete-block schedule: same workload seed is replayed under each strategy. */
export function buildTrialSchedule({ modes = ["s0", "s1", "s2"], userCounts = [1, 10, 50, 100, 200], patterns = ["hotspot", "mixed", "distributed"], repeats = 30, seed = 20261019 }) {
  if (!Array.isArray(modes) || modes.length < 2) throw new Error("At least two strategy modes are required.");
  if (!Array.isArray(userCounts) || !Array.isArray(patterns)) throw new Error("Factor lists must be arrays.");
  if (!Number.isInteger(repeats) || repeats < 1) throw new Error("repeats must be positive.");
  const random = seededRandom(seed);
  const shuffle = (items) => {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const target = Math.floor(random() * (index + 1));
      [copy[index], copy[target]] = [copy[target], copy[index]];
    }
    return copy;
  };
  const blocks = [];
  for (const concurrency of userCounts) {
    for (const pattern of patterns) {
      for (let repetition = 1; repetition <= repeats; repetition += 1) {
        const blockId = `u${concurrency}-${pattern}-r${repetition}`;
        const blockSeed = `${seed}|${blockId}`;
        blocks.push({ blockId, concurrency, pattern, repetition, blockSeed, modes: shuffle(modes) });
      }
    }
  }
  return shuffle(blocks).flatMap((block, orderIndex) => block.modes.map((mode, strategyOrder) => ({
    ...block,
    mode,
    order_index: orderIndex * block.modes.length + strategyOrder + 1,
  })));
}

export const rawMaps = new WeakSet();

export function Raw() {
  const map = Object.create(null);
  rawMaps.add(map);
  return map;
}

/**
 * @param {any} [data]
 * @param {{ status?: number | null, page?: any, cacheSeconds?: number | null, replayed?: boolean }} [options]
 */
export function Result(
  data = null,
  {
    status = null,
    page = undefined,
    cacheSeconds = null,
    replayed = false,
  } = {},
) {
  return { data, status, page, cacheSeconds, replayed };
}

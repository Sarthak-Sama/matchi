type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export function omit<T extends object, K extends keyof T>(
  obj: T,
  keys: readonly K[],
): DistributiveOmit<T, K> {
  const dropped = new Set<PropertyKey>(keys);
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) => !dropped.has(key)),
  ) as DistributiveOmit<T, K>;
}

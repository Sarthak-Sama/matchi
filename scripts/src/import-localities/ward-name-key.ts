export function wardNameKey(wardCode: string, name: string): string {
  return `${wardCode}\u0000${name}`;
}

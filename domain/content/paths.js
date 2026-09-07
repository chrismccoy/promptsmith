export const COUNT = 'count';

export function at(prefix, name) {
  return prefix ? `${prefix}.${name}` : name;
}

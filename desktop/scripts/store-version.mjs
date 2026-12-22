/**
 * The version of the Store's package. The Store refuses a version that starts with 0, so its first number is one higher
 * than that of Catervas: 0.1.11 is 1.1.11 there, and 1.0.0 will be 2.0.0. A newer Catervas so always has a higher one.
 */
export function storeVersion(version) {
  const found = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!found) throw new Error(`"${version}" is not a release that the Store can take.`);
  return `${Number(found[1]) + 1}.${found[2]}.${found[3]}`;
}

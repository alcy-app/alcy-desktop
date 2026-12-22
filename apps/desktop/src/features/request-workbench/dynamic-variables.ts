/** Variables the app fills in on each send. Mirrors `DYNAMIC_VARIABLES` in `alcy-domain`. */
const DYNAMIC_VARIABLES: ReadonlySet<string> = new Set(['$guid', '$randomUUID', '$timestamp', '$isoTimestamp', '$randomInt'])

/** A variable the person defined with the same name comes first. */
export function isDynamicVariable(name: string): boolean {
  return DYNAMIC_VARIABLES.has(name)
}

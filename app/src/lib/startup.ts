/** A few parallel reads keep one slow bot from holding up the rest of startup. */
export async function warmProfiles(profiles: string[], load: (profile: string) => Promise<unknown>, at = 3) {
  const queue = profiles.values()
  const worker = async () => {
    for (const profile of queue) await load(profile).catch(() => {})
  }
  await Promise.all(Array.from({ length: Math.min(at, profiles.length) }, worker))
}

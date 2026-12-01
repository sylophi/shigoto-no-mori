// Two builds link only on the same core. Every other module names a version
// of its own, and a call into one the two builds hold at different versions
// is refused alone. The switches a link keeps current (command access,
// sharing) are at the core's version.
export const CORE_VERSION = 22;

// A mirror runs on sync's calls (its follower takes the bundles sync
// receives), so the two change as one.
export const MIRROR_VERSION = 2;

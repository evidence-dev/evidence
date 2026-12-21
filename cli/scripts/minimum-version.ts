/**
 * Oldest CLI version still supported. Released CLIs below it stop with "no longer
 * supported, run `evidence upgrade`" (`serve` only warns, so deployments keep running).
 *
 * Raise it in the same PR as the change that breaks older CLIs; the next CLI release
 * publishes it to `minimum` in cli/version.json. It can't be above the version being
 * released, so set it to the last released version or lower.
 */
export const MINIMUM_CLI_VERSION = '0.1.0-alpha';

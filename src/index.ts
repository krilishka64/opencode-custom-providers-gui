/**
 * The server part of the plugin. It exists so OpenCode lists the plugin (and
 * therefore its `./gui-experimental` part) under a stable id: `custom-providers`.
 *
 * Everything that touches the config or the network runs in the desktop app's
 * main process, not here.
 */

export default {
  id: "custom-providers",
  setup() {},
}

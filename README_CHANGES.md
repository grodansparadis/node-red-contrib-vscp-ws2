# Changes in node-red-contrib-vscp-ws2

Every change that goes into a release is listed here, newest release first.
Add each change under **Unreleased** when it is made. When a release is
tagged, rename **Unreleased** to the version and date, and start a new
**Unreleased** section above it.

## v1.0.0 - 2026-12-01

- First release: `vscp-ws2-in`, `vscp-ws2-out` and `vscp-ws2-server` nodes
  for the VSCP ws2 websocket interface, built on node-vscp-ws2.
- The input node emits events in the VSCP JSON format (`head`, `obid`,
  `timestamp_ns`, `class`, `type`, `guid`, `data`, `note`) with
  `timestamp_ns` as a hex string. **Output** selects an object (default) or a
  JSON string.
- The output node accepts the new and the legacy JSON schema, the new and the
  legacy time (`timestamp_ns` or `datetime` + `timestamp`) and VSCP event
  strings, and always sends `timestamp_ns`. A numeric `timestamp_ns` in a JSON
  string keeps its full precision.
